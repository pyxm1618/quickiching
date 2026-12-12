import { randomUUID } from "node:crypto";
import type { Sql } from "postgres";
import type { OutboxDispatcher } from "@/server/payments/outbox-dispatcher";

export type ReconcileMetrics = {
  outboxProcessed: number;
  paymentsRecovered: number;
  refundsReconciled: number;
  checkoutCleaned: number;
  jobsTimedOut: number;
  reservationsReleased: number;
  workflowRunsRecovered: number;
  durationMs: number;
};

export interface ReconcileService {
  runReconcile(options?: { budgetMs?: number }): Promise<ReconcileMetrics>;
}

type PaymentRecoveryRunner = {
  run(options?: { limit?: number; deadlineAt?: number }): Promise<{ settled: number }>;
};

type RefundReconciliationRunner = {
  run(options?: { limit?: number; deadlineAt?: number }): Promise<{ claimed: number }>;
};

export function createReconcileService(dependencies: {
  sql: Sql;
  outboxDispatcher: OutboxDispatcher;
  paymentRecovery?: PaymentRecoveryRunner;
  refundReconciliation?: RefundReconciliationRunner;
}): ReconcileService {
  const { sql, outboxDispatcher, paymentRecovery, refundReconciliation } = dependencies;

  return {
    async runReconcile(options = {}): Promise<ReconcileMetrics> {
      const startTime = Date.now();
      const budgetMs = options.budgetMs ?? 10_000;
      const deadlineAt = startTime + budgetMs;
      // Reserve a slice of budget for fast local DB cleanup (steps 4–7) so serial
      // external Waffo provider queries (steps 2–3) cannot starve local recovery.
      const localReserveMs = Math.min(2_000, Math.floor(budgetMs * 0.2));
      const remoteBudgetMs = Math.max(0, budgetMs - localReserveMs);
      const remoteDeadlineAt = startTime + remoteBudgetMs;
      // When both payment recovery and refund reconciliation are active, reserve half
      // of the remote slice so slow/timed-out payment lookups cannot starve refunds.
      const paymentDeadlineAt = paymentRecovery && refundReconciliation
        ? startTime + Math.floor(remoteBudgetMs * 0.5)
        : remoteDeadlineAt;

      let outboxProcessed = 0;
      let paymentsRecovered = 0;
      let refundsReconciled = 0;
      let checkoutCleaned = 0;
      let jobsTimedOut = 0;
      let reservationsReleased = 0;
      let workflowRunsRecovered = 0;

      const isBudgetExhausted = () => Date.now() >= deadlineAt;
      const isRemoteBudgetExhausted = () => Date.now() >= remoteDeadlineAt;

      // 1. Dispatch pending / failed webhook outbox records.
      if (!isBudgetExhausted()) {
        const dispatchSummary = await outboxDispatcher.dispatchAllPending({
          batchSize: 20,
          maxBatches: 3,
          deadlineAt,
        });
        outboxProcessed = dispatchSummary.processedCount;
      }

      // 2. Recover a missed one-time payment webhook by authenticated provider READ.
      // This must run before expired checkout cleanup so a real succeeded payment
      // can become paid/granted instead of being prematurely frozen for review.
      if (Date.now() < paymentDeadlineAt && paymentRecovery) {
        const paymentSummary = await paymentRecovery.run({ limit: 5, deadlineAt: paymentDeadlineAt });
        paymentsRecovered = paymentSummary.settled;
      }

      // 3. Reconcile durable refund intents by authenticated provider READ only.
      // Pass the exact remote deadline so refund reconciliation enforces the real
      // time boundary via AbortSignal rather than approximating via batch size.
      if (!isRemoteBudgetExhausted() && refundReconciliation) {
        const refundSummary = await refundReconciliation.run({ limit: 5, deadlineAt: remoteDeadlineAt });
        refundsReconciled = refundSummary.claimed;
      }

      // 4. Reconcile expired checkout initializations & expired checkout URLs.
      // Preserve existing updated_at so candidates deferred in step 2 stay rotated
      // behind older uninspected orders on the next recovery sweep.
      if (!isBudgetExhausted()) {
        checkoutCleaned = await sql.begin(async (transaction) => {
          const expiredInitializing = await transaction`
            update payment_orders
            set status = 'financial_review',
                checkout_claim_token = null,
                checkout_claim_expires_at = null,
                checkout_error_code = 'CHECKOUT_PROVIDER_OUTCOME_UNCERTAIN',
                provider_checkout_session_id = null,
                provider_checkout_url = null,
                checkout_expires_at = null
            where status = 'checkout_initializing'
              and checkout_claim_expires_at <= clock_timestamp()
            returning id
          `;

          const expiredCreated = await transaction`
            update payment_orders
            set status = 'financial_review',
                checkout_claim_token = null,
                checkout_claim_expires_at = null,
                provider_checkout_session_id = null,
                provider_checkout_url = null,
                checkout_expires_at = null,
                checkout_error_code = 'CHECKOUT_EXPIRED'
            where status = 'checkout_created'
              and checkout_expires_at <= clock_timestamp()
            returning id
          `;

          return expiredInitializing.length + expiredCreated.length;
        });
      }

      // 5. Reconcile timed-out generation jobs.
      if (!isBudgetExhausted()) {
        const timedOutRows = await sql`
          update generation_jobs
          set status = 'timed_out',
              lease_token = null,
              lease_expires_at = null,
              structured_error_code = 'GENERATION_TIMEOUT',
              updated_at = clock_timestamp()
          where status in ('queued', 'running')
            and timeout_at <= clock_timestamp()
          returning id
        `;
        jobsTimedOut = timedOutRows.length;
      }

      // 6. Release stranded reservations.
      // Lock order MUST match finalizeDeepReadingStep (generation_jobs -> entitlement_reservations -> entitlement_batches)
      // to prevent AB/BA deadlocks during concurrent delivery and reconciliation.
      if (!isBudgetExhausted()) {
        const candidateRows = await sql`
          select r.id as res_id, r.batch_id, r.user_id, r.casting_id, r.job_id
          from entitlement_reservations r
          left join generation_jobs j on j.id = r.job_id
          where r.status = 'reserved'
            and not (
              j.status = 'running'
              and j.lease_expires_at is not null
              and j.lease_expires_at > clock_timestamp()
              and j.timeout_at > clock_timestamp()
            )
            and coalesce(j.status::text, '') <> 'completed'
            and (
              j.status in ('failed', 'timed_out', 'dead_letter')
              or (r.lease_expires_at is not null and r.lease_expires_at <= clock_timestamp())
              or (j.id is null and r.created_at <= clock_timestamp() - interval '10 minutes')
            )
          order by r.created_at asc, r.id asc
          limit 50
        ` as Array<{
          res_id: string;
          batch_id: string;
          user_id: string;
          casting_id: string;
          job_id: string | null;
        }>;

        for (const candidate of candidateRows) {
          if (isBudgetExhausted()) break;
          const released = await sql.begin(async (transaction) => {
            // 1) Lock generation_jobs first (if linked), matching finalizeDeepReadingStep.
            let lockedJob: {
              status: string;
              lease_active: boolean;
            } | null = null;
            if (candidate.job_id) {
              const jobRows = await transaction`
                select status,
                  (status = 'running'
                    and lease_expires_at is not null
                    and lease_expires_at > clock_timestamp()
                    and timeout_at > clock_timestamp()) as lease_active
                from generation_jobs
                where id = ${candidate.job_id}
                limit 1
                for update
              ` as Array<{ status: string; lease_active: boolean }>;
              lockedJob = jobRows[0] ?? null;
            }

            // 2) Lock entitlement_reservations second.
            const resRows = await transaction`
              select id, batch_id,
                (lease_expires_at is not null and lease_expires_at <= clock_timestamp()) as lease_expired,
                (created_at <= clock_timestamp() - interval '10 minutes') as orphan_expired
              from entitlement_reservations
              where id = ${candidate.res_id} and status = 'reserved'
              limit 1
              for update
            ` as Array<{ id: string; batch_id: string; lease_expired: boolean; orphan_expired: boolean }>;
            const reservation = resRows[0];
            if (!reservation) return false;

            if (lockedJob) {
              if (lockedJob.status === "completed" || lockedJob.lease_active) {
                return false;
              }
              const jobTerminated = lockedJob.status === "failed"
                || lockedJob.status === "timed_out"
                || lockedJob.status === "dead_letter";
              if (!jobTerminated && !reservation.lease_expired) {
                return false;
              }
              if (lockedJob.status === "queued" || lockedJob.status === "running") {
                await transaction`
                  update generation_jobs
                  set status = 'timed_out',
                      lease_token = null,
                      lease_expires_at = null,
                      structured_error_code = 'RESERVATION_LEASE_EXPIRED',
                      updated_at = clock_timestamp()
                  where id = ${candidate.job_id}
                    and status in ('queued', 'running')
                `;
              }
            } else if (!reservation.lease_expired && !reservation.orphan_expired) {
              return false;
            }

            await transaction`
              update entitlement_reservations
              set status = 'released', lease_token = null, lease_expires_at = null,
                  updated_at = clock_timestamp()
              where id = ${reservation.id} and status = 'reserved'
            `;
            await transaction`
              update entitlement_batches
              set quantity_reserved = greatest(0, quantity_reserved - 1),
                  quantity_available = quantity_available + 1,
                  updated_at = clock_timestamp()
              where id = ${reservation.batch_id}
            `;
            await transaction`
              insert into entitlement_ledger (
                id, batch_id, order_id, action, quantity, business_key, created_at
              )
              select ${randomUUID()}, ${reservation.batch_id}, b.order_id, 'release', 1,
                ${`release:${reservation.id}`}, clock_timestamp()
              from entitlement_batches b
              where b.id = ${reservation.batch_id}
              on conflict (business_key) do nothing
            `;
            return true;
          });
          if (released) reservationsReleased++;
        }
      }

      // 7. Recover stuck workflow runs.
      if (!isBudgetExhausted()) {
        const recoveredRows = await sql`
          update workflow_runs
          set status = 'failed', error_code = 'WORKFLOW_START_TIMED_OUT', updated_at = clock_timestamp()
          where status = 'start_pending'
            and created_at <= clock_timestamp() - interval '10 minutes'
          returning id
        `;
        workflowRunsRecovered = recoveredRows.length;
      }

      const durationMs = Date.now() - startTime;
      try {
        await sql`
          insert into audit_events (
            id, category, action, entity_type, entity_id, payload, created_at
          ) values (
            ${randomUUID()}, 'reconcile', 'reconcile_sweep_completed', 'system', 'reconcile_cron',
            ${JSON.stringify({
              outboxProcessed,
              paymentsRecovered,
              refundsReconciled,
              checkoutCleaned,
              jobsTimedOut,
              reservationsReleased,
              workflowRunsRecovered,
              durationMs,
              budgetMs,
            })}::jsonb, clock_timestamp()
          )
        `;
      } catch {
        // Audit recording non-blocking.
      }

      return {
        outboxProcessed,
        paymentsRecovered,
        refundsReconciled,
        checkoutCleaned,
        jobsTimedOut,
        reservationsReleased,
        workflowRunsRecovered,
        durationMs,
      };
    },
  };
}
