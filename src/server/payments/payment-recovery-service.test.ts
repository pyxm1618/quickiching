import { describe, expect, it, vi } from "vitest";
import { createPaymentRecoveryService } from "./payment-recovery-service";

const candidate = {
  orderId: "11111111-1111-4111-8111-111111111111",
  environment: "test" as const,
  providerProductId: "PROD_test_three",
  providerOrderId: "ORD_known",
  providerPaymentId: "PAY_known",
  amountMinor: 699,
  currency: "USD" as const,
};

function repository() {
  return {
    listCandidates: vi.fn().mockResolvedValue([candidate]),
    markFinancialReview: vi.fn().mockResolvedValue(undefined),
    markUnpaidTerminal: vi.fn().mockResolvedValue(undefined),
    deferCandidate: vi.fn().mockResolvedValue(undefined),
  };
}

describe("one-time missed payment webhook recovery", () => {
  it("settles exactly one authoritative succeeded one-time payment", async () => {
    const repo = repository();
    const provider = {
      getPayment: vi.fn().mockResolvedValue({
        status: "found",
        payment: {
          environment: "test",
          storeId: "STO_test",
          model: "one_time",
          merchantOrderReference: candidate.orderId,
          providerOrderId: candidate.providerOrderId,
          providerPaymentId: candidate.providerPaymentId,
          providerProductId: candidate.providerProductId,
          status: "succeeded",
          amountMinor: 699,
          currency: "USD",
        },
      }),
    };
    const settle = vi.fn().mockResolvedValue({ outcome: "succeeded" });
    const service = createPaymentRecoveryService({ repository: repo, provider, settle, storeId: "STO_test" });

    await expect(service.run()).resolves.toMatchObject({ checked: 1, settled: 1 });
    expect(provider.getPayment).toHaveBeenCalledWith(expect.objectContaining({
      merchantOrderReference: candidate.orderId,
      providerPaymentId: candidate.providerPaymentId,
      expectedProviderOrderId: candidate.providerOrderId,
      expectedProviderProductId: candidate.providerProductId,
      expectedAmountMinor: 699,
      expectedCurrency: "USD",
    }));
    expect(settle).toHaveBeenCalledWith(expect.objectContaining({
      orderId: candidate.orderId,
      payment: expect.objectContaining({
        providerOrderId: candidate.providerOrderId,
        providerPaymentId: candidate.providerPaymentId,
      }),
      source: "provider_read_reconciliation",
    }));
  });

  it.each(["not_found", "ambiguous", "contract_error"] as const)(
    "never grants on provider read state %s",
    async (status) => {
      const repo = repository();
      const provider = { getPayment: vi.fn().mockResolvedValue({ status }) };
      const settle = vi.fn();
      const service = createPaymentRecoveryService({ repository: repo, provider, settle, storeId: "STO_test" });

      await service.run();
      expect(settle).not.toHaveBeenCalled();
      if (status === "ambiguous" || status === "contract_error") {
        expect(repo.markFinancialReview).toHaveBeenCalledTimes(1);
      }
    },
  );

  it("does not grant a non-succeeded provider payment and rotates pending candidates", async () => {
    const repo = repository();
    const provider = {
      getPayment: vi.fn().mockResolvedValue({
        status: "found",
        payment: {
          environment: "test", storeId: "STO_test", model: "one_time",
          merchantOrderReference: candidate.orderId, providerOrderId: candidate.providerOrderId, providerPaymentId: candidate.providerPaymentId,
          providerProductId: candidate.providerProductId, status: "pending", amountMinor: 699, currency: "USD",
        },
      }),
    };
    const settle = vi.fn();
    const service = createPaymentRecoveryService({ repository: repo, provider, settle, storeId: "STO_test" });
    await expect(service.run()).resolves.toMatchObject({ checked: 1, settled: 0, deferred: 1 });
    expect(settle).not.toHaveBeenCalled();
    expect(repo.deferCandidate).toHaveBeenCalledWith(expect.objectContaining({ orderId: candidate.orderId }));
  });

  it("defers fresh not_found candidates to prevent missed delayed settlements, and only closes after the 24h grace window", async () => {
    const nowMs = Date.UTC(2026, 11, 12, 12, 0, 0);
    const freshCandidate = {
      ...candidate,
      status: "checkout_created",
      checkoutErrorCode: null,
      createdAt: new Date(nowMs - 45 * 60 * 1000),
      checkoutExpiresAt: new Date(nowMs - 15 * 60 * 1000),
    };
    const repoFresh = repository();
    repoFresh.listCandidates.mockResolvedValue([freshCandidate]);
    const serviceFresh = createPaymentRecoveryService({
      repository: repoFresh,
      provider: { getPayment: vi.fn().mockResolvedValue({ status: "not_found" }) },
      settle: vi.fn(),
      storeId: "STO_test",
      now: () => new Date(nowMs),
    });
    await expect(serviceFresh.run()).resolves.toMatchObject({ checked: 1, settled: 0, closed: 0, deferred: 1 });
    expect(repoFresh.markUnpaidTerminal).not.toHaveBeenCalled();
    expect(repoFresh.deferCandidate).toHaveBeenCalledWith(expect.objectContaining({ orderId: candidate.orderId }));

    // Even in financial_review, within 24h grace window it is deferred (rotated), not permanently closed.
    const withinGraceCandidate = {
      ...candidate,
      status: "financial_review",
      checkoutErrorCode: "CHECKOUT_EXPIRED",
      createdAt: new Date(nowMs - 12 * 60 * 60 * 1000),
      checkoutExpiresAt: null,
    };
    const repoGrace = repository();
    repoGrace.listCandidates.mockResolvedValue([withinGraceCandidate]);
    const serviceGrace = createPaymentRecoveryService({
      repository: repoGrace,
      provider: { getPayment: vi.fn().mockResolvedValue({ status: "not_found" }) },
      settle: vi.fn(),
      storeId: "STO_test",
      now: () => new Date(nowMs),
    });
    await expect(serviceGrace.run()).resolves.toMatchObject({ checked: 1, settled: 0, closed: 0, deferred: 1 });
    expect(repoGrace.markUnpaidTerminal).not.toHaveBeenCalled();
    expect(repoGrace.deferCandidate).toHaveBeenCalledTimes(1);

    // Past 24h grace window in financial_review: permanently closes to prevent indefinite queue churn.
    const staleAbandonedCandidate = {
      ...candidate,
      status: "financial_review",
      checkoutErrorCode: "CHECKOUT_EXPIRED",
      createdAt: new Date(nowMs - 30 * 60 * 60 * 1000),
      checkoutExpiresAt: null,
    };
    const repoStale = repository();
    repoStale.listCandidates.mockResolvedValue([staleAbandonedCandidate]);
    const serviceStale = createPaymentRecoveryService({
      repository: repoStale,
      provider: { getPayment: vi.fn().mockResolvedValue({ status: "not_found" }) },
      settle: vi.fn(),
      storeId: "STO_test",
      now: () => new Date(nowMs),
    });
    await expect(serviceStale.run()).resolves.toMatchObject({ checked: 1, settled: 0, closed: 1, deferred: 0 });
    expect(repoStale.markUnpaidTerminal).toHaveBeenCalledWith(expect.objectContaining({
      orderId: candidate.orderId,
      errorCode: "CHECKOUT_EXPIRED_CONFIRMED",
    }));

    for (const status of ["failed", "canceled"] as const) {
      const repoTerminal = repository();
      const serviceTerminal = createPaymentRecoveryService({
        repository: repoTerminal,
        provider: {
          getPayment: vi.fn().mockResolvedValue({
            status: "found",
            payment: {
              environment: "test", storeId: "STO_test", model: "one_time",
              merchantOrderReference: candidate.orderId, providerOrderId: candidate.providerOrderId,
              providerPaymentId: candidate.providerPaymentId, providerProductId: candidate.providerProductId,
              status, amountMinor: 699, currency: "USD",
            },
          }),
        },
        settle: vi.fn(),
        storeId: "STO_test",
      });
      await expect(serviceTerminal.run()).resolves.toMatchObject({ checked: 1, settled: 0, closed: 1 });
      expect(repoTerminal.markUnpaidTerminal).toHaveBeenCalledWith(expect.objectContaining({
        orderId: candidate.orderId,
        errorCode: "PAYMENT_PROVIDER_CONFIRMED_UNPAID",
      }));
    }
  });

  it("stops issuing new provider queries once deadlineAt is reached", async () => {
    const secondCandidate = { ...candidate, orderId: "22222222-2222-4222-8222-222222222222" };
    const repo = repository();
    repo.listCandidates.mockResolvedValue([candidate, secondCandidate]);
    let currentTime = 1_000;
    const provider = {
      getPayment: vi.fn().mockImplementation(async () => {
        currentTime = 5_000;
        return { status: "not_found" as const };
      }),
    };
    const service = createPaymentRecoveryService({
      repository: repo,
      provider,
      settle: vi.fn(),
      storeId: "STO_test",
      now: () => new Date(currentTime),
    });

    await expect(service.run({ limit: 5, deadlineAt: 4_000 })).resolves.toMatchObject({
      checked: 1,
      settled: 0,
      deferred: 1,
    });
    expect(provider.getPayment).toHaveBeenCalledTimes(1);
  });

  it("fails closed if a provider adapter returns a succeeded payment from another store", async () => {
    const repo = repository();
    const provider = {
      getPayment: vi.fn().mockResolvedValue({
        status: "found",
        payment: {
          environment: "test", storeId: "STO_other", model: "one_time",
          merchantOrderReference: candidate.orderId, providerOrderId: candidate.providerOrderId, providerPaymentId: candidate.providerPaymentId,
          providerProductId: candidate.providerProductId, status: "succeeded", amountMinor: 699, currency: "USD",
        },
      }),
    };
    const settle = vi.fn().mockResolvedValue({ outcome: "succeeded" });
    const service = createPaymentRecoveryService({ repository: repo, provider, settle, storeId: "STO_test" });

    await expect(service.run()).resolves.toMatchObject({ checked: 1, settled: 0, reviewed: 1 });
    expect(settle).not.toHaveBeenCalled();
    expect(repo.markFinancialReview).toHaveBeenCalledWith(expect.objectContaining({
      orderId: candidate.orderId,
      errorCode: "PAYMENT_PROVIDER_READ_STORE_MISMATCH",
    }));
  });
});
