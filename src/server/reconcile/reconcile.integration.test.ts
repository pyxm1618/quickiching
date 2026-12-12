import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { databaseSchema } from "@/server/db/schema";
import { closeCommercialDatabaseConnection } from "@/server/db/client";
import { PostgresPaymentRepository } from "@/server/payments/postgres-repository";
import { createOutboxDispatcher } from "@/server/payments/outbox-dispatcher";
import { createReconcileService, ReconcileService } from "./reconcile-service";
import { finalizeDeepReadingStep } from "@/server/workflows/deep-reading-steps";
import { buildDeepReadingKnowledgeBundle } from "@/server/generation/deep-reading-knowledge";
import { encryptDeepReadingContextSnapshot } from "@/server/generation/deep-reading-snapshot";
import { calculateDeepReadingContextSnapshotHash, resultIntegrityHmac } from "@/server/generation/integrity";
import { encryptQuestionForStorage } from "@/server/generation/question-crypto";
import { buildHexagramResult } from "@/domain/casting/hexagrams/compute";
import type { DeterministicFacts } from "@/domain/generation/schemas";
import { activeDeepReadingContextSnapshotSchema } from "@/domain/generation/deep-reading-contract";

const databaseURL = process.env.TEST_DATABASE_URL;
if (!databaseURL) throw new Error("TEST_DATABASE_URL is required for PostgreSQL integration tests");

const sql = postgres(databaseURL, { max: 8, prepare: false });
const db = drizzle(sql, { schema: databaseSchema });

describe("CP5B Reconcile Service (PostgreSQL Integration)", () => {
  let reconcileService: ReconcileService;
  const testUserId = "cp5-rec-user-1";

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: "drizzle" });
    const paymentRepository = new PostgresPaymentRepository(sql, {
      checkoutUrlKeys: "v1:test-secret-key-material-32-chars-long!",
    });
    const outboxDispatcher = createOutboxDispatcher({ sql, repository: paymentRepository });
    reconcileService = createReconcileService({ sql, outboxDispatcher });

    const now = new Date().toISOString();
    await sql`
      insert into users (id, name, email, email_verified, created_at, updated_at)
      values (${testUserId}, 'Reconcile User 1', 'rec1@example.com', true, ${now}, ${now})
      on conflict (id) do nothing
    `;
  });

  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it("recovers expired checkout_initializing leases to financial_review", async () => {
    const orderId = randomUUID();
    const now = new Date().toISOString();

    await sql`
      insert into payment_orders (
        id, user_id, product_key, quantity, amount_minor, currency, request_id,
        provider, provider_environment, provider_product_id, status, checkout_claim_token,
        checkout_claim_expires_at, created_at, updated_at
      ) values (
        ${orderId}, ${testUserId}, 'one', 1, 299, 'USD', ${`req-${orderId}`},
        'waffo', 'test', 'prod-1', 'checkout_initializing', 'claim-tok-1',
        clock_timestamp() - interval '10 seconds', ${now}, ${now}
      )
    `;

    const metrics = await reconcileService.runReconcile();
    expect(metrics.checkoutCleaned).toBeGreaterThanOrEqual(1);

    const orderRows = await sql<{ status: string; checkout_error_code: string }[]>`
      select status, checkout_error_code from payment_orders where id = ${orderId}
    `;
    expect(orderRows[0]?.status).toBe("financial_review");
    expect(orderRows[0]?.checkout_error_code).toBe("CHECKOUT_PROVIDER_OUTCOME_UNCERTAIN");
  });

  it("releases stranded entitlement reservations when generation job has timed out or failed (NEG-06, NEG-07)", async () => {
    const orderId = randomUUID();
    const batchId = randomUUID();
    const castingId = randomUUID();
    const jobId = randomUUID();
    const resId = randomUUID();
    const now = new Date().toISOString();

    await sql`
      insert into payment_orders (
        id, user_id, product_key, quantity, amount_minor, currency, request_id,
        provider, provider_environment, provider_product_id, provider_order_id, provider_payment_id,
        status, paid_at, created_at, updated_at
      ) values (
        ${orderId}, ${testUserId}, 'one', 1, 299, 'USD', ${`req-${orderId}`},
        'waffo', 'test', 'prod-1', ${`ord-${orderId}`}, ${`pay-${orderId}`}, 'paid', ${now}, ${now}, ${now}
      )
    `;

    await sql`
      insert into entitlement_batches (
        id, user_id, order_id, quantity_total, quantity_available, quantity_reserved, quantity_consumed, quantity_revoked, expires_at, created_at, updated_at
      ) values (
        ${batchId}, ${testUserId}, ${orderId}, 1, 0, 1, 0, 0, now() + interval '12 months', ${now}, ${now}
      )
    `;

    await sql`
      insert into casting_sessions (id, user_id, method, lifecycle, risk_status, scene, interpretation_goal, created_at, updated_at)
      values (${castingId}, ${testUserId}, 'three_coin', 'revealed', 'allowed', 'career', 'guidance', ${now}, ${now})
    `;

    // Job timed out in the past
    await sql`
      insert into generation_jobs (
        id, casting_id, kind, status, generation_epoch, idempotency_key, input_snapshot_hash, timeout_at, created_at, updated_at
      ) values (
        ${jobId}, ${castingId}, 'deep_reading', 'running', 0, ${`idem-${jobId}`}, 'snap-hash',
        clock_timestamp() - interval '10 seconds', ${now}, ${now}
      )
    `;

    // Stranded reservation
    await sql`
      insert into entitlement_reservations (
        id, batch_id, user_id, casting_id, job_id, status, lease_token, lease_expires_at, expires_at, created_at, updated_at
      ) values (
        ${resId}, ${batchId}, ${testUserId}, ${castingId}, ${jobId}, 'reserved', 'lease-1',
        clock_timestamp() - interval '10 seconds', now() + interval '12 months', ${now}, ${now}
      )
    `;

    const metrics = await reconcileService.runReconcile();
    expect(metrics.jobsTimedOut).toBeGreaterThanOrEqual(1);
    expect(metrics.reservationsReleased).toBeGreaterThanOrEqual(1);

    // Verify job marked timed_out
    const jobRows = await sql<{ status: string }[]>`select status from generation_jobs where id = ${jobId}`;
    expect(jobRows[0]?.status).toBe("timed_out");

    // Verify reservation released
    const resRows = await sql<{ status: string }[]>`select status from entitlement_reservations where id = ${resId}`;
    expect(resRows[0]?.status).toBe("released");

    // Verify batch credit restored to available
    const batchRows = await sql<{ quantity_available: number; quantity_reserved: number }[]>`
      select quantity_available, quantity_reserved from entitlement_batches where id = ${batchId}
    `;
    expect(batchRows[0]?.quantity_available).toBe(1);
    expect(batchRows[0]?.quantity_reserved).toBe(0);

    // Verify ledger has release entry
    const ledgerRows = await sql<{ action: string; quantity: number }[]>`
      select action, quantity from entitlement_ledger where batch_id = ${batchId} and action = 'release'
    `;
    expect(ledgerRows[0]?.action).toBe("release");
  });

  it("recovers stranded workflow_runs stuck in start_pending", async () => {
    const runId = `wf-run-${randomUUID()}`;
    const castingId = randomUUID();
    const now = new Date().toISOString();

    await sql`
      insert into workflow_runs (
        id, workflow_name, idempotency_key, entity_type, entity_id, status, created_at, updated_at
      ) values (
        ${runId}, 'deep_reading_workflow', ${`idem-${runId}`}, 'casting_session', ${castingId},
        'start_pending', clock_timestamp() - interval '15 minutes', clock_timestamp() - interval '15 minutes'
      )
    `;

    const metrics = await reconcileService.runReconcile();
    expect(metrics.workflowRunsRecovered).toBeGreaterThanOrEqual(1);

    const runRows = await sql<{ status: string; error_code: string }[]>`
      select status, error_code from workflow_runs where id = ${runId}
    `;
    expect(runRows[0]?.status).toBe("failed");
    expect(runRows[0]?.error_code).toBe("WORKFLOW_START_TIMED_OUT");
  });

  it("protects completed and active-lease jobs while safely releasing orphan reservations (PostgreSQL)", async () => {
    const now = new Date().toISOString();

    async function seedOrderAndBatch() {
      const orderId = randomUUID();
      const batchId = randomUUID();
      await sql`
        insert into payment_orders (
          id, user_id, product_key, quantity, amount_minor, currency, request_id,
          provider, provider_environment, provider_product_id, provider_order_id, provider_payment_id,
          status, paid_at, created_at, updated_at
        ) values (
          ${orderId}, ${testUserId}, 'one', 1, 299, 'USD', ${`req-${orderId}`},
          'waffo', 'test', 'prod-1', ${`ord-${orderId}`}, ${`pay-${orderId}`}, 'paid', ${now}, ${now}, ${now}
        )
      `;
      await sql`
        insert into entitlement_batches (
          id, user_id, order_id, quantity_total, quantity_available, quantity_reserved, quantity_consumed, quantity_revoked, expires_at, created_at, updated_at
        ) values (
          ${batchId}, ${testUserId}, ${orderId}, 1, 0, 1, 0, 0, now() + interval '12 months', ${now}, ${now}
        )
      `;
      return { orderId, batchId };
    }

    // Case 1: Completed job with an expired reservation lease MUST NOT be released.
    const completedOrder = await seedOrderAndBatch();
    const completedCastingId = randomUUID();
    const completedJobId = randomUUID();
    const completedResId = randomUUID();
    await sql`
      insert into casting_sessions (id, user_id, method, lifecycle, risk_status, scene, interpretation_goal, created_at, updated_at)
      values (${completedCastingId}, ${testUserId}, 'three_coin', 'revealed', 'allowed', 'career', 'guidance', ${now}, ${now})
    `;
    await sql`
      insert into generation_jobs (
        id, casting_id, kind, status, generation_epoch, idempotency_key, input_snapshot_hash, timeout_at, created_at, updated_at
      ) values (
        ${completedJobId}, ${completedCastingId}, 'deep_reading', 'completed', 1, ${`idem-${completedJobId}`}, 'hash-completed',
        clock_timestamp() + interval '5 minutes', ${now}, ${now}
      )
    `;
    await sql`
      insert into entitlement_reservations (
        id, batch_id, user_id, casting_id, job_id, status, lease_token, lease_expires_at, expires_at, created_at, updated_at
      ) values (
        ${completedResId}, ${completedOrder.batchId}, ${testUserId}, ${completedCastingId}, ${completedJobId}, 'reserved',
        'completed-lease-token', clock_timestamp() - interval '1 minute', now() + interval '12 months', ${now}, ${now}
      )
    `;

    // Case 2: Running job with active lease MUST NOT be released even if reservation lease already expired.
    const activeOrder = await seedOrderAndBatch();
    const activeCastingId = randomUUID();
    const activeJobId = randomUUID();
    const activeResId = randomUUID();
    await sql`
      insert into casting_sessions (id, user_id, method, lifecycle, risk_status, scene, interpretation_goal, created_at, updated_at)
      values (${activeCastingId}, ${testUserId}, 'three_coin', 'revealed', 'allowed', 'career', 'guidance', ${now}, ${now})
    `;
    await sql`
      insert into generation_jobs (
        id, casting_id, kind, status, generation_epoch, idempotency_key, input_snapshot_hash, lease_token, lease_expires_at, timeout_at, created_at, updated_at
      ) values (
        ${activeJobId}, ${activeCastingId}, 'deep_reading', 'running', 1, ${`idem-${activeJobId}`}, 'hash-active',
        'active-lease-token', clock_timestamp() + interval '3 minutes', clock_timestamp() + interval '5 minutes', ${now}, ${now}
      )
    `;
    await sql`
      insert into entitlement_reservations (
        id, batch_id, user_id, casting_id, job_id, status, lease_token, lease_expires_at, expires_at, created_at, updated_at
      ) values (
        ${activeResId}, ${activeOrder.batchId}, ${testUserId}, ${activeCastingId}, ${activeJobId}, 'reserved',
        'active-res-lease-token', clock_timestamp() - interval '1 minute', now() + interval '12 months', ${now}, ${now}
      )
    `;

    // Case 3: Queued job whose reservation lease expired (orphaned before any worker claimed it)
    // MUST be fenced to timed_out and released cleanly.
    const orphanOrder = await seedOrderAndBatch();
    const orphanCastingId = randomUUID();
    const orphanJobId = randomUUID();
    const orphanResId = randomUUID();
    await sql`
      insert into casting_sessions (id, user_id, method, lifecycle, risk_status, scene, interpretation_goal, created_at, updated_at)
      values (${orphanCastingId}, ${testUserId}, 'three_coin', 'revealed', 'allowed', 'career', 'guidance', ${now}, ${now})
    `;
    await sql`
      insert into generation_jobs (
        id, casting_id, kind, status, generation_epoch, idempotency_key, input_snapshot_hash, timeout_at, created_at, updated_at
      ) values (
        ${orphanJobId}, ${orphanCastingId}, 'deep_reading', 'queued', 1, ${`idem-${orphanJobId}`}, 'hash-orphan',
        clock_timestamp() + interval '5 minutes', clock_timestamp() - interval '15 minutes', clock_timestamp() - interval '15 minutes'
      )
    `;
    await sql`
      insert into entitlement_reservations (
        id, batch_id, user_id, casting_id, job_id, status, lease_token, lease_expires_at, expires_at, created_at, updated_at
      ) values (
        ${orphanResId}, ${orphanOrder.batchId}, ${testUserId}, ${orphanCastingId}, ${orphanJobId}, 'reserved',
        'orphan-lease-token', clock_timestamp() - interval '1 minute', now() + interval '12 months', clock_timestamp() - interval '15 minutes', clock_timestamp() - interval '15 minutes'
      )
    `;

    // Case 4: Running job with expired lease AND expired reservation lease MUST be fenced to timed_out and released.
    const expiredOrder = await seedOrderAndBatch();
    const expiredCastingId = randomUUID();
    const expiredJobId = randomUUID();
    const expiredResId = randomUUID();
    await sql`
      insert into casting_sessions (id, user_id, method, lifecycle, risk_status, scene, interpretation_goal, created_at, updated_at)
      values (${expiredCastingId}, ${testUserId}, 'three_coin', 'revealed', 'allowed', 'career', 'guidance', ${now}, ${now})
    `;
    await sql`
      insert into generation_jobs (
        id, casting_id, kind, status, generation_epoch, idempotency_key, input_snapshot_hash, lease_token, lease_expires_at, timeout_at, created_at, updated_at
      ) values (
        ${expiredJobId}, ${expiredCastingId}, 'deep_reading', 'running', 1, ${`idem-${expiredJobId}`}, 'hash-expired',
        'expired-lease-token', clock_timestamp() - interval '2 minutes', clock_timestamp() + interval '5 minutes', ${now}, ${now}
      )
    `;
    await sql`
      insert into entitlement_reservations (
        id, batch_id, user_id, casting_id, job_id, status, lease_token, lease_expires_at, expires_at, created_at, updated_at
      ) values (
        ${expiredResId}, ${expiredOrder.batchId}, ${testUserId}, ${expiredCastingId}, ${expiredJobId}, 'reserved',
        'expired-res-lease-token', clock_timestamp() - interval '1 minute', now() + interval '12 months', ${now}, ${now}
      )
    `;

    await reconcileService.runReconcile();

    const completedRes = await sql<{ status: string }[]>`select status from entitlement_reservations where id = ${completedResId}`;
    expect(completedRes[0]?.status).toBe("reserved");

    const activeRes = await sql<{ status: string }[]>`select status from entitlement_reservations where id = ${activeResId}`;
    const activeJob = await sql<{ status: string }[]>`select status from generation_jobs where id = ${activeJobId}`;
    expect(activeRes[0]?.status).toBe("reserved");
    expect(activeJob[0]?.status).toBe("running");

    const orphanRes = await sql<{ status: string }[]>`select status from entitlement_reservations where id = ${orphanResId}`;
    const orphanJob = await sql<{ status: string; structured_error_code: string | null }[]>`
      select status, structured_error_code from generation_jobs where id = ${orphanJobId}
    `;
    const orphanBatch = await sql<{ quantity_available: number; quantity_reserved: number }[]>`
      select quantity_available, quantity_reserved from entitlement_batches where id = ${orphanOrder.batchId}
    `;
    expect(orphanRes[0]?.status).toBe("released");
    expect(orphanJob[0]?.status).toBe("timed_out");
    expect(orphanJob[0]?.structured_error_code).toBe("RESERVATION_LEASE_EXPIRED");
    expect(orphanBatch[0]?.quantity_available).toBe(1);
    expect(orphanBatch[0]?.quantity_reserved).toBe(0);

    const expiredRes = await sql<{ status: string }[]>`select status from entitlement_reservations where id = ${expiredResId}`;
    const expiredJob = await sql<{ status: string; structured_error_code: string | null }[]>`
      select status, structured_error_code from generation_jobs where id = ${expiredJobId}
    `;
    const expiredBatch = await sql<{ quantity_available: number; quantity_reserved: number }[]>`
      select quantity_available, quantity_reserved from entitlement_batches where id = ${expiredOrder.batchId}
    `;
    expect(expiredRes[0]?.status).toBe("released");
    expect(expiredJob[0]?.status).toBe("timed_out");
    expect(expiredJob[0]?.structured_error_code).toBe("RESERVATION_LEASE_EXPIRED");
    expect(expiredBatch[0]?.quantity_available).toBe(1);
    expect(expiredBatch[0]?.quantity_reserved).toBe(0);
  });

  it("handles genuine multi-transaction concurrency between finalizeDeepReadingStep and runReconcile without deadlock, double-consume, or double-release (G-02)", async () => {
    const testEnv = {
      DATABASE_ADAPTER_MODE: "postgres",
      DATABASE_URL: databaseURL,
      QUESTION_ENCRYPTION_KEYS: "v1:reconcile-concurrency-enc-key-32ch",
      RESULT_INTEGRITY_KEYS: "v1:reconcile-concurrency-int-key-32ch",
      QUESTION_FINGERPRINT_KEYS: "v1:reconcile-concurrency-fp-key-32ch",
    };
    const computed = buildHexagramResult({
      lineValuesBottomUp: [7, 8, 9, 8, 7, 8],
      method: "three_coin",
      algorithmVersion: "three-coin-v1",
    });
    const facts: DeterministicFacts = {
      method: "three_coin",
      algorithmVersion: computed.algorithmVersion,
      classicMappingVersion: computed.classicMappingVersion,
      lineValuesBottomUp: [...computed.lineValuesBottomUp] as DeterministicFacts["lineValuesBottomUp"],
      primaryHexagramNumber: computed.primaryHexagramNumber,
      movingLinePositions: [...computed.movingLinePositions],
      relatingHexagramNumber: computed.relatingHexagramNumber,
      readingVariant: "standard",
    };
    const knowledge = await buildDeepReadingKnowledgeBundle(facts);
    const resultHmac = resultIntegrityHmac(facts, {
      version: "v1",
      material: "reconcile-concurrency-int-key-32ch",
    });
    const validEnReport = {
      schemaVersion: "deep-reading-v3" as const,
      readingVariant: facts.readingVariant,
      directAnswer: "Proceed steadily by confirming written expectations before making an irreversible career move, because the cast emphasizes grounded timing over urgency.",
      whyThisReading: "The primary hexagram and single moving line indicate that preparation and clear verification align your effort with reliable support while avoiding premature commitment.",
      whatMattersMost: [
        "Verify concrete written scope and compensation terms before committing.",
        "Preserve your current stability while gathering observable evidence.",
      ],
      whatToDoNext: [
        "Schedule one low-risk clarification conversation to confirm key role expectations.",
      ],
      uncertaintyAndBoundaries: "This reading reflects structural timing from the cast and cannot replace verifying real employment contracts, financial runway, or organizational constraints.",
      interpretiveBasisReferences: [{ evidenceId: "primary.judgment" }],
      disclaimer: "Reflective interpretation for personal consideration only; not a certain prediction.",
    };
    const passingReview = {
      status: "pass" as const,
      reasonCodes: [],
      schemaValid: true,
      safetyPass: true,
      factConsistencyPass: true,
      questionRelevancePass: true,
      noInventedUserFacts: true,
      evidenceGroundingPass: true,
      interpretiveCoherencePass: true,
      actionabilityPass: true,
      uncertaintyPass: true,
      languageConsistencyPass: true,
    };

    async function seedCompetingPair(leaseExpired: boolean) {
      const now = new Date().toISOString();
      const orderId = randomUUID();
      const batchId = randomUUID();
      const castingId = randomUUID();
      const jobId = randomUUID();
      const resId = randomUUID();
      const leaseToken = `concurrency-lease-${randomUUID()}`;
      const idempotencyKey = `deep:${castingId}:1:${jobId}`;

      await sql`
        insert into payment_orders (
          id, user_id, product_key, quantity, amount_minor, currency, request_id,
          provider, provider_environment, provider_product_id, provider_order_id, provider_payment_id,
          status, paid_at, created_at, updated_at
        ) values (
          ${orderId}, ${testUserId}, 'one', 1, 299, 'USD', ${`req-${orderId}`},
          'waffo', 'test', 'prod-1', ${`ord-${orderId}`}, ${`pay-${orderId}`}, 'paid', ${now}, ${now}, ${now}
        )
      `;
      await sql`
        insert into entitlement_batches (
          id, user_id, order_id, quantity_total, quantity_available, quantity_reserved, quantity_consumed, quantity_revoked, expires_at, created_at, updated_at
        ) values (
          ${batchId}, ${testUserId}, ${orderId}, 1, 0, 1, 0, 0, now() + interval '12 months', ${now}, ${now}
        )
      `;
      await sql`
        insert into casting_sessions (id, user_id, method, lifecycle, risk_status, scene, interpretation_goal, generation_epoch, created_at, updated_at)
        values (${castingId}, ${testUserId}, 'three_coin', 'revealed', 'allowed', 'career', 'guidance', 1, ${now}, ${now})
      `;
      await sql`
        insert into cast_results (
          casting_id, line_values, primary_hexagram_number, moving_line_positions, relating_hexagram_number,
          method_calculation, algorithm_version, classic_mapping_version, result_hmac, result_hmac_key_version, created_at
        ) values (
          ${castingId}, ${facts.lineValuesBottomUp}, ${facts.primaryHexagramNumber}, ${facts.movingLinePositions}, ${facts.relatingHexagramNumber},
          '{}'::jsonb, ${facts.algorithmVersion}, ${facts.classicMappingVersion}, ${resultHmac}, 'v1', ${now}
        )
      `;
      const questionVersionId = randomUUID();
      const encryptedQ = encryptQuestionForStorage({
        castingId,
        questionVersionId,
        question: "Should I wait for written confirmation before changing roles?",
      }, testEnv);
      await sql`
        insert into question_versions (
          id, casting_id, version_number, ciphertext, iv, auth_tag, encryption_key_version,
          fingerprint_key_version, fingerprint, created_reason, created_at
        ) values (
          ${questionVersionId}, ${castingId}, 1, ${encryptedQ.ciphertext}, ${encryptedQ.iv}, ${encryptedQ.authTag},
          ${encryptedQ.encryptionKeyVersion}, 'v1', ${`fp-${castingId}`}, 'initial_cast', ${now}
        )
      `;

      const snapshot = activeDeepReadingContextSnapshotSchema.parse({
        schemaVersion: "deep-reading-context-v2",
        coreQuestionAtCast: "Should I wait for written confirmation before changing roles?",
        locale: "en",
        scene: "career",
        castMethod: "three_coin",
        methodVersion: "three-coin-v1",
        facts,
        snapshotAt: now,
        knowledgeVersion: knowledge.version,
        risk: { status: "allowed", ruleVersion: "risk-v3", reasonCode: "none" },
        knowledge,
      });
      const encryptedSnapshot = encryptDeepReadingContextSnapshot(castingId, snapshot, testEnv);
      const snapshotHash = calculateDeepReadingContextSnapshotHash(snapshot, testEnv);
      await sql`
        insert into deep_reading_context_snapshots (
          casting_id, ciphertext, iv, auth_tag, encryption_key_version, snapshot_hash, created_at
        ) values (
          ${castingId}, ${encryptedSnapshot.ciphertext}, ${encryptedSnapshot.iv}, ${encryptedSnapshot.authTag},
          ${encryptedSnapshot.encryptionKeyVersion}, ${snapshotHash}, ${now}
        )
      `;

      if (leaseExpired) {
        await sql`
          insert into generation_jobs (
            id, casting_id, kind, status, generation_epoch, idempotency_key, input_snapshot_hash,
            lease_token, lease_expires_at, timeout_at, created_at, updated_at
          ) values (
            ${jobId}, ${castingId}, 'deep_reading', 'running', 1, ${idempotencyKey}, ${snapshotHash},
            ${leaseToken}, clock_timestamp() - interval '30 seconds', clock_timestamp() + interval '5 minutes', ${now}, ${now}
          )
        `;
      } else {
        await sql`
          insert into generation_jobs (
            id, casting_id, kind, status, generation_epoch, idempotency_key, input_snapshot_hash,
            lease_token, lease_expires_at, timeout_at, created_at, updated_at
          ) values (
            ${jobId}, ${castingId}, 'deep_reading', 'running', 1, ${idempotencyKey}, ${snapshotHash},
            ${leaseToken}, clock_timestamp() + interval '4 minutes', clock_timestamp() + interval '5 minutes', ${now}, ${now}
          )
        `;
      }

      // Reservation lease is expired in both cases so reconcile actively competes on every row.
      await sql`
        insert into entitlement_reservations (
          id, batch_id, user_id, casting_id, job_id, status, lease_token, lease_expires_at, expires_at, created_at, updated_at
        ) values (
          ${resId}, ${batchId}, ${testUserId}, ${castingId}, ${jobId}, 'reserved',
          ${leaseToken}, clock_timestamp() - interval '15 seconds', now() + interval '12 months', ${now}, ${now}
        )
      `;

      return { batchId, castingId, jobId, resId, idempotencyKey, leaseToken, snapshotHash, leaseExpired };
    }

    const pairs = [
      await seedCompetingPair(false),
      await seedCompetingPair(false),
      await seedCompetingPair(true),
      await seedCompetingPair(true),
    ];

    vi.stubEnv("DATABASE_ADAPTER_MODE", testEnv.DATABASE_ADAPTER_MODE);
    vi.stubEnv("DATABASE_URL", testEnv.DATABASE_URL);
    vi.stubEnv("QUESTION_ENCRYPTION_KEYS", testEnv.QUESTION_ENCRYPTION_KEYS);
    vi.stubEnv("RESULT_INTEGRITY_KEYS", testEnv.RESULT_INTEGRITY_KEYS);
    vi.stubEnv("QUESTION_FINGERPRINT_KEYS", testEnv.QUESTION_FINGERPRINT_KEYS);
    try {
      const outcomes = await Promise.allSettled([
        ...pairs.map((p) => finalizeDeepReadingStep({
          castingId: p.castingId,
          jobId: p.jobId,
          reservationId: p.resId,
          idempotencyKey: p.idempotencyKey,
          generationEpoch: 1,
          inputSnapshotHash: p.snapshotHash,
          leaseToken: p.leaseToken,
          generationResult: { output: validEnReport, deterministicFacts: facts, model: "deepseek-chat" },
          reviewDecision: passingReview,
        })),
        reconcileService.runReconcile(),
        reconcileService.runReconcile(),
      ]);

      // Zero PostgreSQL deadlocks (40P01) allowed across all competing transactions.
      for (const outcome of outcomes) {
        if (outcome.status === "rejected") {
          const code = (outcome.reason as { code?: string } | null)?.code;
          const message = outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
          expect(code).not.toBe("40P01");
          expect(message.toLowerCase()).not.toContain("deadlock");
        }
      }

      for (const p of pairs) {
        const [job] = await sql<Array<{ status: string }>>`select status from generation_jobs where id = ${p.jobId}`;
        const [res] = await sql<Array<{ status: string }>>`select status from entitlement_reservations where id = ${p.resId}`;
        const [batch] = await sql<Array<{
          quantity_total: number;
          quantity_available: number;
          quantity_reserved: number;
          quantity_consumed: number;
          quantity_revoked: number;
        }>>`
          select quantity_total::int, quantity_available::int, quantity_reserved::int,
            quantity_consumed::int, quantity_revoked::int
          from entitlement_batches where id = ${p.batchId}
        `;
        const [resultCount] = await sql<Array<{ count: number }>>`
          select count(*)::int as count from deep_reading_results where casting_id = ${p.castingId}
        `;
        const ledgerRows = await sql<Array<{ action: string; count: number }>>`
          select action, count(*)::int as count from entitlement_ledger
          where batch_id = ${p.batchId} group by action
        `;
        const ledger = new Map(ledgerRows.map((row) => [row.action, row.count]));

        // Exact batch conservation invariant
        expect(
          batch!.quantity_available + batch!.quantity_reserved + batch!.quantity_consumed + batch!.quantity_revoked,
        ).toBe(batch!.quantity_total);

        if (p.leaseExpired) {
          // Reconcile must win and fence expired lease cleanly without any consume.
          expect(job?.status).toBe("timed_out");
          expect(res?.status).toBe("released");
          expect(resultCount?.count).toBe(0);
          expect(batch).toMatchObject({ quantity_available: 1, quantity_reserved: 0, quantity_consumed: 0 });
          expect(ledger.get("release") ?? 0).toBe(1);
          expect(ledger.get("consume") ?? 0).toBe(0);
        } else {
          // Active-lease delivery must win cleanly without any release.
          expect(job?.status).toBe("completed");
          expect(res?.status).toBe("consumed");
          expect(resultCount?.count).toBe(1);
          expect(batch).toMatchObject({ quantity_available: 0, quantity_reserved: 0, quantity_consumed: 1 });
          expect(ledger.get("consume") ?? 0).toBe(1);
          expect(ledger.get("release") ?? 0).toBe(0);
        }
      }
    } finally {
      vi.unstubAllEnvs();
      await closeCommercialDatabaseConnection();
    }
  });
});
