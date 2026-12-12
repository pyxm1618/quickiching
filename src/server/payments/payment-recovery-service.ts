import type { AuthoritativePayment, OneTimePaymentAuthority } from "./provider-authority";

export type PaymentRecoveryCandidate = {
  orderId: string;
  environment: "test" | "prod";
  providerProductId: string;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  amountMinor: number;
  currency: "USD";
  status?: string;
  checkoutErrorCode?: string | null;
  createdAt?: Date;
  checkoutExpiresAt?: Date | null;
};

export type PaymentRecoveryRepository = {
  listCandidates(input: { limit: number; now: Date }): Promise<PaymentRecoveryCandidate[]>;
  markFinancialReview(input: { orderId: string; errorCode: string; now: Date }): Promise<void>;
  markUnpaidTerminal(input: { orderId: string; errorCode: string; now: Date }): Promise<void>;
  deferCandidate(input: { orderId: string; now: Date }): Promise<void>;
};

type PaymentRecoverySettlement = (input: {
  orderId: string;
  payment: AuthoritativePayment;
  source: "provider_read_reconciliation";
  now: Date;
}) => Promise<{ outcome: "succeeded" | "already_settled" | "financial_review" }>;

export function createPaymentRecoveryService(dependencies: {
  repository: PaymentRecoveryRepository;
  provider: Pick<OneTimePaymentAuthority, "getPayment">;
  settle: PaymentRecoverySettlement;
  storeId: string;
  now?: () => Date;
}) {
  const now = dependencies.now ?? (() => new Date());

  return {
    async run(options: { limit?: number; deadlineAt?: number } = {}): Promise<{
      checked: number;
      settled: number;
      reviewed: number;
      closed: number;
      deferred: number;
    }> {
      const startedAt = now();
      if (options.deadlineAt !== undefined && startedAt.getTime() >= options.deadlineAt) {
        return { checked: 0, settled: 0, reviewed: 0, closed: 0, deferred: 0 };
      }
      const candidates = await dependencies.repository.listCandidates({
        limit: Math.max(1, Math.min(options.limit ?? 5, 20)),
        now: startedAt,
      });
      let checked = 0;
      let settled = 0;
      let reviewed = 0;
      let closed = 0;
      let deferred = 0;

      for (const candidate of candidates) {
        const remainingMs = options.deadlineAt === undefined ? undefined : options.deadlineAt - now().getTime();
        if (remainingMs !== undefined && remainingMs <= 0) break;

        checked++;
        let lookup: Awaited<ReturnType<OneTimePaymentAuthority["getPayment"]>>;
        try {
          lookup = await dependencies.provider.getPayment({
            environment: candidate.environment,
            storeId: dependencies.storeId,
            merchantOrderReference: candidate.orderId,
            ...(candidate.providerPaymentId ? { providerPaymentId: candidate.providerPaymentId } : {}),
            ...(candidate.providerOrderId ? { expectedProviderOrderId: candidate.providerOrderId } : {}),
            expectedProviderProductId: candidate.providerProductId,
            expectedAmountMinor: candidate.amountMinor,
            expectedCurrency: candidate.currency,
            ...(remainingMs !== undefined ? { signal: AbortSignal.timeout(remainingMs) } : {}),
          });
        } catch {
          const failureTime = now();
          if (options.deadlineAt !== undefined && failureTime.getTime() >= options.deadlineAt) {
            // Rotate the timed-out candidate to the tail of updated_at ordering without
            // closing it so subsequent runs make fair progress and never drop valid payments.
            await dependencies.repository.deferCandidate({
              orderId: candidate.orderId,
              now: failureTime,
            });
            deferred++;
            break;
          }
          await dependencies.repository.markFinancialReview({
            orderId: candidate.orderId,
            errorCode: "PAYMENT_PROVIDER_READ_UNAVAILABLE",
            now: failureTime,
          });
          reviewed++;
          continue;
        }

        if (lookup.status === "found" && lookup.payment.storeId !== dependencies.storeId) {
          await dependencies.repository.markFinancialReview({
            orderId: candidate.orderId,
            errorCode: "PAYMENT_PROVIDER_READ_STORE_MISMATCH",
            now: now(),
          });
          reviewed++;
          continue;
        }

        if (lookup.status === "found" && lookup.payment.status === "succeeded") {
          const result = await dependencies.settle({
            orderId: candidate.orderId,
            payment: lookup.payment,
            source: "provider_read_reconciliation",
            now: now(),
          });
          if (result.outcome === "succeeded" || result.outcome === "already_settled") settled++;
          else reviewed++;
          continue;
        }

        if (lookup.status === "not_found") {
          // Never permanently close an order on provider not_found (nor shorten recovery
          // when checkout_expires_at was cleared on expiry cleanup). Rotate updated_at to
          // the queue tail so queue fairness holds without losing delayed settlements.
          await dependencies.repository.deferCandidate({
            orderId: candidate.orderId,
            now: now(),
          });
          deferred++;
          continue;
        }

        if (lookup.status === "found" && lookup.payment.status === "pending") {
          await dependencies.repository.deferCandidate({
            orderId: candidate.orderId,
            now: now(),
          });
          deferred++;
          continue;
        }

        if (lookup.status === "found") {
          await dependencies.repository.markUnpaidTerminal({
            orderId: candidate.orderId,
            errorCode: "PAYMENT_PROVIDER_CONFIRMED_UNPAID",
            now: now(),
          });
          closed++;
          continue;
        }

        if (lookup.status === "ambiguous" || lookup.status === "contract_error") {
          await dependencies.repository.markFinancialReview({
            orderId: candidate.orderId,
            errorCode: lookup.status === "ambiguous"
              ? "PAYMENT_PROVIDER_READ_AMBIGUOUS"
              : "PAYMENT_PROVIDER_READ_CONTRACT_ERROR",
            now: now(),
          });
          reviewed++;
        }
      }

      return { checked, settled, reviewed, closed, deferred };
    },
  };
}
