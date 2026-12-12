import type { AuthoritativePayment, OneTimePaymentAuthority } from "./provider-authority";

export const NOT_FOUND_TERMINAL_GRACE_MS = 24 * 60 * 60 * 1000;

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

function canCloseNotFoundCandidate(candidate: PaymentRecoveryCandidate, now: Date): boolean {
  if (candidate.status !== "financial_review") return false;
  if (
    candidate.checkoutErrorCode !== "CHECKOUT_EXPIRED"
    && candidate.checkoutErrorCode !== "CHECKOUT_PROVIDER_OUTCOME_UNCERTAIN"
    && candidate.checkoutErrorCode !== "PAYMENT_PROVIDER_READ_UNAVAILABLE"
  ) {
    return false;
  }
  const referenceTime = candidate.checkoutExpiresAt ?? candidate.createdAt;
  if (!referenceTime || !Number.isFinite(referenceTime.getTime())) return false;
  return now.getTime() - referenceTime.getTime() >= NOT_FOUND_TERMINAL_GRACE_MS;
}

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
          if (options.deadlineAt !== undefined && now().getTime() >= options.deadlineAt) {
            break;
          }
          await dependencies.repository.markFinancialReview({
            orderId: candidate.orderId,
            errorCode: "PAYMENT_PROVIDER_READ_UNAVAILABLE",
            now: now(),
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
          const checkTime = now();
          if (canCloseNotFoundCandidate(candidate, checkTime)) {
            await dependencies.repository.markUnpaidTerminal({
              orderId: candidate.orderId,
              errorCode: "CHECKOUT_EXPIRED_CONFIRMED",
              now: checkTime,
            });
            closed++;
          } else {
            // Do not permanently close on a single early not_found; rotate to the tail
            // of the updated_at queue so delayed settlements remain recoverable while
            // never starving newer orders.
            await dependencies.repository.deferCandidate({
              orderId: candidate.orderId,
              now: checkTime,
            });
            deferred++;
          }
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
