import { WaffoPancakeError } from "@waffo/pancake-ts";
import { describe, expect, it, vi } from "vitest";
import {
  RefundWriteNotDispatchedError,
  RefundWriteRejectedError,
} from "./provider-authority";
import { createWaffoAuthority } from "./waffo-authority";

const config = {
  environment: "test" as const,
  merchantId: "MER_test",
  privateKey: "private-key",
  storeId: "STO_test",
};

function payment(overrides: Record<string, unknown> = {}) {
  return {
    id: "PAY_0000000000000000000001",
    orderId: "ORD_test",
    status: "succeeded",
    orderMerchantExternalId: "11111111-1111-4111-8111-111111111111",
    snapshotAmountDetails: { currency: "USD", total: "6.99" },
    onetimeOrder: {
      id: "ORD_test",
      testMode: true,
      store: { id: "STO_test" },
      onetimeProduct: { id: "PROD_test_three" },
    },
    subscriptionOrder: null,
    ...overrides,
  };
}

function fakeClient(input: {
  payments?: unknown[];
  paymentsCount?: number;
  refundTickets?: unknown[];
  refundTicketsCount?: number;
  refundTicket?: unknown;
  refunds?: unknown[];
  refundsCount?: number;
  post?: ReturnType<typeof vi.fn>;
}) {
  const post = input.post ?? vi.fn(async () => ({
    status: 200,
    data: { ticket: {
      id: "RT_test",
      status: "pending",
      subjectId: "PAY_0000000000000000000001",
      refundTicketMerchantExternalId: "22222222-2222-4222-8222-222222222222",
      metadata: JSON.stringify({ quickIChingRefundIntentId: "22222222-2222-4222-8222-222222222222" }),
    } },
  }));
  const client = {
    auth: {
      issueSessionToken: vi.fn(),
    },
    customer: vi.fn(),
    http: { post },
    graphql: {
      query: vi.fn(async ({ query }: { query: string }) => {
        if (query.includes("refundTicket(id:")) {
          return { data: { refundTicket: input.refundTicket ?? null } };
        }
        if (query.includes("refundTickets(")) {
          return {
            data: {
              refundTickets: input.refundTickets ?? [],
              refundTicketsCount: input.refundTicketsCount ?? (input.refundTickets?.length ?? 0),
            },
          };
        }
        if (query.includes("refunds(")) {
          return {
            data: {
              refunds: input.refunds ?? [],
              refundsCount: input.refundsCount ?? (input.refunds?.length ?? 0),
            },
          };
        }
        if (query.includes("payments(")) {
          return {
            data: {
              payments: input.payments ?? [payment()],
              paymentsCount: input.paymentsCount ?? (input.payments?.length ?? 1),
            },
          };
        }
        throw new Error(`unexpected query: ${query}`);
      }),
    },
  };
  return { client, post };
}

const refundRequest = {
  environment: "test" as const,
  storeId: "STO_test",
  buyerIdentity: "user-1",
  providerPaymentId: "PAY_0000000000000000000001",
  expectedProviderOrderId: "ORD_test",
  merchantOrderReference: "11111111-1111-4111-8111-111111111111",
  expectedProviderProductId: "PROD_test_three",
  amountMinor: 699,
  currency: "USD" as const,
  reason: "Customer request",
  refundIntentId: "22222222-2222-4222-8222-222222222222",
};

describe("Waffo 0.19.1 authoritative one-time boundary", () => {
  it("accepts exactly one matching succeeded one-time payment", async () => {
    const fake = fakeClient({});
    const authority = createWaffoAuthority(config, () => fake.client as never);

    await expect(authority.getPayment({
      environment: "test",
      storeId: "STO_test",
      merchantOrderReference: "11111111-1111-4111-8111-111111111111",
      expectedProviderProductId: "PROD_test_three",
      expectedAmountMinor: 699,
      expectedCurrency: "USD",
    })).resolves.toEqual({
      status: "found",
      payment: {
        environment: "test",
        storeId: "STO_test",
        model: "one_time",
        merchantOrderReference: "11111111-1111-4111-8111-111111111111",
        providerOrderId: "ORD_test",
        providerPaymentId: "PAY_0000000000000000000001",
        providerProductId: "PROD_test_three",
        status: "succeeded",
        amountMinor: 699,
        currency: "USD",
      },
    });
  });

  it("fails closed for subscription, wrong store/product, or multiple payment matches", async () => {
    const subscription = fakeClient({
      payments: [payment({ onetimeOrder: null, subscriptionOrder: { id: "ORD_test", store: { id: "STO_test" } } })],
    });
    await expect(createWaffoAuthority(config, () => subscription.client as never).getPayment({
      environment: "test", storeId: "STO_test",
      merchantOrderReference: "11111111-1111-4111-8111-111111111111",
      expectedProviderProductId: "PROD_test_three", expectedAmountMinor: 699, expectedCurrency: "USD",
    })).resolves.toEqual({ status: "contract_error" });

    const wrongProduct = fakeClient({ payments: [payment({
      onetimeOrder: { id: "ORD_test", testMode: true, store: { id: "STO_test" }, onetimeProduct: { id: "PROD_wrong" } },
    })] });
    await expect(createWaffoAuthority(config, () => wrongProduct.client as never).getPayment({
      environment: "test", storeId: "STO_test",
      merchantOrderReference: "11111111-1111-4111-8111-111111111111",
      expectedProviderProductId: "PROD_test_three", expectedAmountMinor: 699, expectedCurrency: "USD",
    })).resolves.toEqual({ status: "contract_error" });

    const multiple = fakeClient({ payments: [payment(), payment({ id: "PAY_other" })], paymentsCount: 2 });
    await expect(createWaffoAuthority(config, () => multiple.client as never).getPayment({
      environment: "test", storeId: "STO_test",
      merchantOrderReference: "11111111-1111-4111-8111-111111111111",
      expectedProviderProductId: "PROD_test_three", expectedAmountMinor: 699, expectedCurrency: "USD",
    })).resolves.toEqual({ status: "ambiguous" });
  });

  it("uses only the merchant transport and stable local refund correlation", async () => {
    const fake = fakeClient({});
    const authority = createWaffoAuthority(config, () => fake.client as never);

    await expect(authority.requestRefund(refundRequest))
      .resolves.toEqual({ providerTicketId: "RT_test", status: "pending" });

    expect(fake.client.auth.issueSessionToken).not.toHaveBeenCalled();
    expect(fake.client.customer).not.toHaveBeenCalled();
    expect(fake.post).toHaveBeenCalledWith("/v1/actions/refund-ticket/create-ticket", {
      paymentId: "PAY_0000000000000000000001",
      reason: "Customer request",
      requestedAmount: { amount: "6.99", currency: "USD" },
      refundTicketMerchantExternalId: refundRequest.refundIntentId,
      metadata: { quickIChingRefundIntentId: refundRequest.refundIntentId },
    }, { noIdempotency: true });
  });

  it("fails the refund preflight before POST when the known provider order does not match", async () => {
    const fake = fakeClient({});
    const authority = createWaffoAuthority(config, () => fake.client as never);

    await expect(authority.requestRefund({ ...refundRequest, expectedProviderOrderId: "ORD_wrong" }))
      .rejects.toBeInstanceOf(RefundWriteNotDispatchedError);
    expect(fake.post).not.toHaveBeenCalled();
  });

  it("classifies authoritative preflight failure as definitely not dispatched", async () => {
    const fake = fakeClient({ payments: [] });
    const authority = createWaffoAuthority(config, () => fake.client as never);

    await expect(authority.requestRefund(refundRequest))
      .rejects.toBeInstanceOf(RefundWriteNotDispatchedError);
    expect(fake.post).not.toHaveBeenCalled();
  });

  it("classifies SDK validation before the refund request as definitely not dispatched", async () => {
    const post = vi.fn(async () => {
      throw new WaffoPancakeError(400, [{ message: "Invalid paymentId", layer: "sdk" }]);
    });
    const fake = fakeClient({ post });
    const authority = createWaffoAuthority(config, () => fake.client as never);

    await expect(authority.requestRefund(refundRequest))
      .rejects.toBeInstanceOf(RefundWriteNotDispatchedError);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("classifies a structured non-retryable 4xx as definite provider rejection", async () => {
    const post = vi.fn(async () => {
      throw new WaffoPancakeError(422, [{ message: "Refund request rejected", layer: "ticket" }]);
    });
    const fake = fakeClient({ post });
    const authority = createWaffoAuthority(config, () => fake.client as never);

    const promise = authority.requestRefund(refundRequest);
    await expect(promise).rejects.toBeInstanceOf(RefundWriteRejectedError);
    await expect(promise).rejects.toMatchObject({ status: 422 });
  });

  it("keeps non-JSON and conflict responses in the unknown-outcome class", async () => {
    for (const error of [
      new WaffoPancakeError(502, [{
        message: "Non-JSON response from /v1/actions/refund-ticket/create-ticket",
        layer: "sdk",
      }]),
      new WaffoPancakeError(409, [{ message: "Conflict", layer: "ticket" }]),
    ]) {
      const fake = fakeClient({ post: vi.fn(async () => { throw error; }) });
      const authority = createWaffoAuthority(config, () => fake.client as never);

      await expect(authority.requestRefund(refundRequest)).rejects.toBe(error);
    }
  });

  it("requires exact refund ticket correlation and exact refund relation", async () => {
    const refundIntentId = refundRequest.refundIntentId;
    const ticket = {
      id: "RT_test",
      status: "processing",
      subjectId: "PAY_0000000000000000000001",
      refundTicketMerchantExternalId: refundIntentId,
      metadata: JSON.stringify({ quickIChingRefundIntentId: refundIntentId }),
    };
    const refund = {
      id: "RF_test",
      paymentId: "PAY_0000000000000000000001",
      ticketId: "RT_test",
      status: "succeeded",
      testMode: true,
      requestedAmountDetails: { amount: "6.99", currency: "USD" },
      orderMerchantExternalId: "11111111-1111-4111-8111-111111111111",
      refundTicketMerchantExternalId: refundIntentId,
    };
    const fake = fakeClient({ refundTicket: ticket, refunds: [refund], refundsCount: 1 });
    const authority = createWaffoAuthority(config, () => fake.client as never);

    await expect(authority.getRefundSettlement({
      environment: "test", storeId: "STO_test", providerPaymentId: "PAY_0000000000000000000001",
      merchantOrderReference: "11111111-1111-4111-8111-111111111111",
      expectedProviderOrderId: "ORD_test", expectedProviderProductId: "PROD_test_three", paymentAmountMinor: 699,
      amountMinor: 699, currency: "USD", refundIntentId, providerTicketId: "RT_test",
    })).resolves.toEqual({
      status: "succeeded",
      providerTicketId: "RT_test",
      providerRefundId: "RF_test",
      amountMinor: 699,
      currency: "USD",
    });

    const mismatched = fakeClient({ refundTicket: { ...ticket, refundTicketMerchantExternalId: "wrong" } });
    await expect(createWaffoAuthority(config, () => mismatched.client as never).getRefundSettlement({
      environment: "test", storeId: "STO_test", providerPaymentId: "PAY_0000000000000000000001",
      merchantOrderReference: "11111111-1111-4111-8111-111111111111",
      expectedProviderOrderId: "ORD_test", expectedProviderProductId: "PROD_test_three", paymentAmountMinor: 699,
      amountMinor: 699, currency: "USD", refundIntentId, providerTicketId: "RT_test",
    })).resolves.toEqual({ status: "contract_error" });
  });

  it("aborts a hanging refund write after writeTimeoutMs as an unknown outcome", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const hangingFetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(init.signal?.reason ?? new DOMException("aborted", "AbortError"));
        }, { once: true });
      })) as unknown as typeof fetch;
      const fake = fakeClient({
        post: vi.fn(),
      });
      const authority = createWaffoAuthority(
        { ...config, fetch: hangingFetch, writeTimeoutMs: 25 },
        (requestFetch) => ({
          ...fake.client,
          http: {
            post: async () => {
              await requestFetch!("https://api.waffo.ai/v1/actions/refund-ticket/create-ticket", { method: "POST" });
              throw new Error("unreachable");
            },
          },
        }) as never,
      );

      const error = await authority.requestRefund(refundRequest).catch((err: unknown) => err);
      expect(error).toBeInstanceOf(DOMException);
      expect((error as DOMException).name).toBe("TimeoutError");
      expect(error).not.toBeInstanceOf(RefundWriteNotDispatchedError);
      expect(error).not.toBeInstanceOf(RefundWriteRejectedError);
    } finally {
      errorSpy.mockRestore();
    }
  });
});
