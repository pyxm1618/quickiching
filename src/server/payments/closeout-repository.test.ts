import { describe, expect, it, vi } from "vitest";
import { CloseoutPaymentRepository } from "./closeout-repository";
import type { NormalizedWaffoWebhook } from "./waffo-webhook";

const settlementMock = vi.hoisted(() => ({
  applyRefundSettlement: vi.fn(),
}));

vi.mock("@/server/refunds/refund-settlement-core", () => ({
  applyRefundSettlement: settlementMock.applyRefundSettlement,
}));

const ORDER_ID = "11111111-1111-4111-8111-111111111111";
const INBOX_ID = "22222222-2222-4222-8222-222222222222";
const OUTBOX_ID = "33333333-3333-4333-8333-333333333333";

function makeEvent(overrides: Partial<NormalizedWaffoWebhook> = {}): NormalizedWaffoWebhook {
  return {
    provider: "waffo",
    providerEnvironment: "test",
    deliveryId: "del-1",
    eventId: "RF_1",
    eventType: "refund.succeeded",
    storeId: "STO_test",
    orderMerchantExternalId: ORDER_ID,
    merchantProvidedBuyerIdentity: "user-1",
    internalOrderId: ORDER_ID,
    refundTicketMerchantExternalId: null,
    providerOrderId: "ORD_1",
    providerPaymentId: "PAY_1",
    productKey: "three",
    providerProductId: "PROD_test_three",
    currency: "USD",
    amountMinor: 699,
    taxAmount: "0.00",
    total: "6.99",
    payloadSha256: "a".repeat(64),
    canonicalPayloadSha256: "b".repeat(64),
    supported: true,
    manualReviewReason: null,
    ...overrides,
  };
}

function createFakeSql(options: {
  event: NormalizedWaffoWebhook;
  order: Record<string, unknown>;
  existingIntent?: Record<string, unknown> | null;
  insertConflictIntent?: Record<string, unknown> | null;
}) {
  const queries: string[] = [];
  let leaseToken = "";
  let insertedIntent: Record<string, unknown> | null = options.existingIntent ?? null;

  const runner = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join(" ").replace(/\s+/g, " ").trim().toLowerCase();
    queries.push(query);

    if (query.startsWith("select event_type from payment_webhook_inbox")) {
      return [{ event_type: options.event.eventType }];
    }
    if (query.startsWith("select * from payment_webhook_inbox where id =")) {
      return [{
        id: INBOX_ID,
        status: "received",
        attempt_count: 0,
        normalized_payload: options.event,
      }];
    }
    if (query.startsWith("select * from payment_outbox where inbox_id =")) {
      return [{
        id: OUTBOX_ID,
        inbox_id: INBOX_ID,
        status: "pending",
        attempt_count: 0,
        lease_token: null,
        lease_expires_at: null,
      }];
    }
    if (query.startsWith("update payment_outbox set status = 'processing'")) {
      leaseToken = String(values[1]);
      return [];
    }
    if (query.startsWith("select id from payment_orders where id =")) {
      return [{ id: ORDER_ID }];
    }
    if (query.startsWith("select * from payment_orders where id =")) {
      return [options.order];
    }
    if (query.startsWith("select * from refund_intents where order_id =")) {
      return insertedIntent ? [insertedIntent] : [];
    }
    if (query.startsWith("insert into refund_intents")) {
      if (options.insertConflictIntent) {
        insertedIntent = options.insertConflictIntent;
        return [];
      }
      insertedIntent = {
        id: String(values[0]),
        order_id: String(values[1]),
        user_id: String(values[2]),
        provider_environment: String(values[3]),
        requested_minor: Number(values[4]),
        currency: String(values[5]),
        status: "approved",
      };
      return [insertedIntent];
    }
    if (
      query.startsWith("update payment_outbox set status = 'pending'")
      || query.startsWith("update payment_outbox set topic = 'financial_review'")
      || query.startsWith("update payment_outbox set status = 'completed'")
      || query.startsWith("update payment_webhook_inbox set status = 'pending_order'")
      || query.startsWith("update payment_webhook_inbox set status = 'processed'")
    ) {
      return [{ id: leaseToken ? OUTBOX_ID : INBOX_ID }];
    }
    return [];
  };

  const sql = Object.assign(runner, {
    begin: async (callback: (tx: typeof runner) => Promise<unknown>) => callback(runner),
  });

  return { sql: sql as any, queries };
}

describe("CloseoutPaymentRepository.processRefundInbox validation and ordering", () => {
  it("never inserts a refund_intent when payload validation fails before settlement", async () => {
    settlementMock.applyRefundSettlement.mockReset();
    const { sql, queries } = createFakeSql({
      event: makeEvent({ merchantProvidedBuyerIdentity: "wrong-user" }),
      order: {
        id: ORDER_ID,
        user_id: "user-1",
        provider_environment: "test",
        currency: "USD",
        product_key: "three",
        provider_product_id: "PROD_test_three",
        provider_order_id: "ORD_1",
        provider_payment_id: "PAY_1",
        amount_minor: 699,
        status: "paid",
      },
    });
    const repo = new CloseoutPaymentRepository(sql);

    const outcome = await repo.processInbox(INBOX_ID);

    expect(outcome).toEqual({
      outcome: "financial_review",
      reason: "PAYMENT_BUYER_IDENTITY_MISMATCH",
      orderId: ORDER_ID,
    });
    expect(queries.some((q) => q.startsWith("insert into refund_intents"))).toBe(false);
    expect(settlementMock.applyRefundSettlement).not.toHaveBeenCalled();
  });

  it("defers out-of-order refund.succeeded on checkout_created orders instead of locking financial_review", async () => {
    settlementMock.applyRefundSettlement.mockReset();
    const { sql, queries } = createFakeSql({
      event: makeEvent(),
      order: {
        id: ORDER_ID,
        user_id: "user-1",
        provider_environment: "test",
        currency: "USD",
        product_key: "three",
        provider_product_id: "PROD_test_three",
        provider_order_id: null,
        provider_payment_id: null,
        amount_minor: 699,
        status: "checkout_created",
      },
    });
    const repo = new CloseoutPaymentRepository(sql);

    const outcome = await repo.processInbox(INBOX_ID);

    expect(outcome).toEqual({ outcome: "pending_order" });
    expect(queries.some((q) => q.startsWith("insert into refund_intents"))).toBe(false);
    expect(queries.some((q) => q.includes("insert into payment_financial_reviews"))).toBe(false);
    expect(queries.some((q) => q.startsWith("update payment_webhook_inbox set status = 'pending_order'"))).toBe(true);
    expect(settlementMock.applyRefundSettlement).not.toHaveBeenCalled();
  });

  it("ignores refund.failed without forging an approved refund_intent when no intent exists", async () => {
    settlementMock.applyRefundSettlement.mockReset();
    const { sql, queries } = createFakeSql({
      event: makeEvent({ eventType: "refund.failed" }),
      order: {
        id: ORDER_ID,
        user_id: "user-1",
        provider_environment: "test",
        currency: "USD",
        product_key: "three",
        provider_product_id: "PROD_test_three",
        provider_order_id: "ORD_1",
        provider_payment_id: "PAY_1",
        amount_minor: 699,
        status: "paid",
      },
    });
    const repo = new CloseoutPaymentRepository(sql);

    const outcome = await repo.processInbox(INBOX_ID);

    expect(outcome).toEqual({ outcome: "ignored", orderId: ORDER_ID });
    expect(queries.some((q) => q.startsWith("insert into refund_intents"))).toBe(false);
    expect(settlementMock.applyRefundSettlement).not.toHaveBeenCalled();
  });

  it("handles concurrent refund_intents ON CONFLICT (order_id) after all validations pass", async () => {
    const existingId = "44444444-4444-4444-8444-444444444444";
    settlementMock.applyRefundSettlement.mockReset().mockResolvedValue({ outcome: "succeeded" });
    const { sql, queries } = createFakeSql({
      event: makeEvent(),
      order: {
        id: ORDER_ID,
        user_id: "user-1",
        provider_environment: "test",
        currency: "USD",
        product_key: "three",
        provider_product_id: "PROD_test_three",
        provider_order_id: "ORD_1",
        provider_payment_id: "PAY_1",
        amount_minor: 699,
        status: "paid",
      },
      insertConflictIntent: {
        id: existingId,
        order_id: ORDER_ID,
        requested_minor: 699,
        status: "approved",
      },
    });
    const repo = new CloseoutPaymentRepository(sql);

    const outcome = await repo.processInbox(INBOX_ID);

    expect(outcome).toEqual({ outcome: "revoked", orderId: ORDER_ID });
    expect(queries.some((q) => q.startsWith("insert into refund_intents") && q.includes("on conflict (order_id) do nothing"))).toBe(true);
    expect(settlementMock.applyRefundSettlement).toHaveBeenCalledWith(
      sql,
      expect.objectContaining({ refundId: existingId, orderId: ORDER_ID, status: "succeeded" }),
    );
  });
});
