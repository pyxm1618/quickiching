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

  it("rotates not_found candidates via deferCandidate without permanently closing them, and only closes authoritative failed/canceled payments", async () => {
    const nowMs = Date.UTC(2026, 11, 12, 12, 0, 0);
    for (const staleCandidate of [
      {
        ...candidate,
        status: "checkout_created",
        checkoutErrorCode: null,
        createdAt: new Date(nowMs - 45 * 60 * 1000),
        checkoutExpiresAt: new Date(nowMs - 15 * 60 * 1000),
      },
      {
        ...candidate,
        status: "financial_review",
        checkoutErrorCode: "CHECKOUT_EXPIRED",
        createdAt: new Date(nowMs - 30 * 60 * 60 * 1000),
        checkoutExpiresAt: null,
      },
    ]) {
      const repoNotFound = repository();
      repoNotFound.listCandidates.mockResolvedValue([staleCandidate]);
      const serviceNotFound = createPaymentRecoveryService({
        repository: repoNotFound,
        provider: { getPayment: vi.fn().mockResolvedValue({ status: "not_found" }) },
        settle: vi.fn(),
        storeId: "STO_test",
        now: () => new Date(nowMs),
      });
      await expect(serviceNotFound.run()).resolves.toMatchObject({ checked: 1, settled: 0, closed: 0, deferred: 1 });
      expect(repoNotFound.markUnpaidTerminal).not.toHaveBeenCalled();
      expect(repoNotFound.deferCandidate).toHaveBeenCalledWith(expect.objectContaining({ orderId: candidate.orderId }));
    }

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

  it("rotates a candidate that throws on deadline exhaustion instead of leaving it pinned at queue head (P1-A2-01)", async () => {
    const secondCandidate = { ...candidate, orderId: "22222222-2222-4222-8222-222222222222" };
    const repo = repository();
    repo.listCandidates.mockResolvedValue([candidate, secondCandidate]);
    let currentTime = 1_000;
    const provider = {
      getPayment: vi.fn().mockImplementation(async () => {
        currentTime = 5_000;
        throw new Error("AbortError: signal timed out");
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
      closed: 0,
      reviewed: 0,
      deferred: 1,
    });
    expect(provider.getPayment).toHaveBeenCalledTimes(1);
    expect(repo.deferCandidate).toHaveBeenCalledWith({
      orderId: candidate.orderId,
      now: new Date(5_000),
    });
    expect(repo.markUnpaidTerminal).not.toHaveBeenCalled();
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
