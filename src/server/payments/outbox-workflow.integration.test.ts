import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { closeCommercialDatabaseConnection } from "@/server/db/client";
import { loadPostgresEntitlementBalance } from "@/server/loaders";
import { PostgresRefundRepository } from "@/server/refunds/postgres-refund-repository";
import { PostgresRefundDispatchOutcomeRepository } from "@/server/refunds/postgres-refund-dispatch-outcomes";
import { PostgresRefundReconciliationRepository } from "@/server/refunds/postgres-refund-reconciliation";
import { createRefundCommandService } from "@/server/refunds/refund-command-service";
import { createRefundReconciliationService } from "@/server/refunds/refund-reconciliation-service";
import { applyRefundSettlement } from "@/server/refunds/refund-settlement-core";
import { CloseoutPaymentRepository } from "./closeout-repository";
import { PostgresPaymentRepository } from "./postgres-repository";
import { dispatchPendingPaymentOutboxStep } from "./outbox-workflow";
import { canonicalWaffoPayloadHash, verifyAndNormalizeWaffoWebhook, type NormalizedWaffoWebhook } from "./waffo-webhook";
import { createWaffoWebhookService } from "./webhook-service";

const databaseURL = process.env.TEST_DATABASE_URL;
if (!databaseURL || !["127.0.0.1", "localhost"].includes(new URL(databaseURL).hostname)) {
  throw new Error("A temporary localhost TEST_DATABASE_URL is required; no real Waffo orders are created");
}
const sql = postgres(databaseURL, { max: 8, prepare: false });
const db = drizzle(sql);
const refunds = new PostgresRefundRepository(sql);
const outcomes = new PostgresRefundDispatchOutcomeRepository(sql);
const ingestionRepository = new CloseoutPaymentRepository(sql);
const legacyRepository = new PostgresPaymentRepository(sql);
const storeId = "STO_runtime_test";
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const webhook = createWaffoWebhookService({
  repository: ingestionRepository,
  verifyAndNormalize: (body, signature) => verifyAndNormalizeWaffoWebhook(body, signature, {
    environment: "test", storeId, publicKey: publicKey.export({ type: "spki", format: "pem" }).toString(),
  }),
});
const legacyError = "REFUND_ORDER_ALREADY_REFUNDED_WITHOUT_INTENT_SETTLEMENT";

type Order = { orderId: string; userId: string; providerOrderId: string; providerPaymentId: string };

async function pendingOrder(userId: string): Promise<Order> {
  const orderId = randomUUID();
  await sql`
    insert into payment_orders (
      id, user_id, product_key, quantity, amount_minor, currency, request_id,
      provider, provider_environment, provider_product_id, status, created_at, updated_at
    ) values (
      ${orderId}, ${userId}, 'one', 1, 299, 'USD', ${`runtime-${orderId}`},
      'waffo', 'test', 'PROD_runtime_one', 'pending', now(), now()
    )
  `;
  return { orderId, userId, providerOrderId: `ORD_${orderId}`, providerPaymentId: `PAY_${orderId}` };
}

async function ingest(order: Order, eventType: string, refundId: string | null = null, providerRefundId: string | null = null) {
  const rawBody = JSON.stringify({
    id: randomUUID(), timestamp: new Date().toISOString(), eventType,
    eventId: providerRefundId ?? order.providerPaymentId, storeId, storeName: "Local runtime regression", mode: "test",
    data: {
      orderId: order.providerOrderId, paymentId: order.providerPaymentId,
      orderMerchantExternalId: order.orderId, merchantProvidedBuyerIdentity: order.userId,
      refundTicketMerchantExternalId: refundId, currency: "USD", amount: "2.99", taxAmount: "0.00", total: "2.99",
      orderMetadata: { internalOrderId: order.orderId, productKey: "one", providerProductId: "PROD_runtime_one" },
    },
  });
  const timestamp = String(Date.now());
  const signature = sign("RSA-SHA256", Buffer.from(`${timestamp}.${rawBody}`), privateKey).toString("base64");
  return webhook.ingest(rawBody, `t=${timestamp},v1=${signature}`);
}

async function sourceSnapshot(orderId: string) {
  return {
    order: await sql`select * from payment_orders where id = ${orderId}`,
    batch: await sql`select * from entitlement_batches where order_id = ${orderId}`,
    ledger: await sql`select * from entitlement_ledger where order_id = ${orderId} order by id`,
    refund: await sql`select * from refund_intents where order_id = ${orderId}`,
  };
}

async function fixture(options: {
  missingGrant?: boolean;
  refundEventType?: "refund.succeeded" | "refund.failed";
  correlationFault?: "unknown" | "malformed" | "foreign";
} = {}) {
  const suffix = randomUUID();
  const userId = `runtime-refund-${suffix}`;
  await sql`
    insert into users (id, name, email, email_verified, created_at, updated_at)
    values (${userId}, 'Local Runtime Refund', ${`${suffix}@runtime-refund.example.com`}, true, now(), now())
  `;
  const original = await pendingOrder(userId);
  const originalPayment = await ingest(original, "order.completed");
  await dispatchPendingPaymentOutboxStep(originalPayment.inboxId);
  const oldRefund = await refunds.apply({ userId, orderId: original.orderId, reason: "Original failed refund", now: new Date() });
  await refunds.decide({ refundId: oldRefund.id, action: "approve", operatorId: "local-operator", now: new Date() });
  await refunds.claimProviderDispatch(oldRefund.id, "local-dispatcher", new Date());
  await outcomes.markProviderDispatchRejected({ refundId: oldRefund.id, errorCode: "REFUND_PROVIDER_REJECTED", now: new Date() });
  const originalSource = await sourceSnapshot(original.orderId);
  expect((await loadPostgresEntitlementBalance(sql, userId)).available).toBe(1);

  const order = await pendingOrder(userId);
  const payment = await ingest(order, "order.completed");
  if (options.missingGrant) {
    // Seed incomplete historical state at INSERT time; immutable evidence guards stay enabled.
    await sql`update payment_orders set status = 'paid', paid_at = now(),
      provider_order_id = ${order.providerOrderId}, provider_payment_id = ${order.providerPaymentId} where id = ${order.orderId}`;
    await sql`insert into entitlement_batches (
      id, user_id, order_id, quantity_total, quantity_available, expires_at
    ) values (${randomUUID()}, ${userId}, ${order.orderId}, 1, 1, now() + interval '12 months')`;
    await sql`update payment_webhook_inbox set status = 'processed', processed_at = now() where id = ${payment.inboxId}`;
    await sql`update payment_outbox set status = 'completed', completed_at = now() where inbox_id = ${payment.inboxId}`;
  } else {
    await dispatchPendingPaymentOutboxStep(payment.inboxId);
  }
  expect((await loadPostgresEntitlementBalance(sql, userId)).available).toBe(2);
  const intent = await refunds.apply({ userId, orderId: order.orderId, reason: "Runtime refund regression", now: new Date() });
  await refunds.decide({ refundId: intent.id, action: "approve", operatorId: "local-operator", now: new Date() });
  const providerTicketId = `TKT_${suffix}`;
  const providerRefundId = `REF_${suffix}`;
  const provider = {
    requestRefund: vi.fn().mockResolvedValue({ providerTicketId, status: "processing" }),
    getRefundSettlement: vi.fn().mockResolvedValue({
      status: "succeeded", providerTicketId, providerRefundId, amountMinor: 299, currency: "USD",
    }),
  };
  const command = createRefundCommandService({
    repository: {
      claimProviderDispatch: refunds.claimProviderDispatch.bind(refunds),
      markProviderDispatchConfirmed: refunds.markProviderDispatchConfirmed.bind(refunds),
      markProviderDispatchAmbiguous: refunds.markProviderDispatchAmbiguous.bind(refunds),
      releaseProviderDispatchNotSent: outcomes.releaseProviderDispatchNotSent.bind(outcomes),
      markProviderDispatchRejected: outcomes.markProviderDispatchRejected.bind(outcomes),
    },
    provider, storeId,
  });
  await expect(command.execute(intent.id, "local-dispatcher")).resolves.toEqual({ outcome: "dispatched" });
  const callbackRefundId = options.correlationFault === "unknown" ? randomUUID()
    : options.correlationFault === "malformed" ? "not-an-intent-id"
      : options.correlationFault === "foreign" ? oldRefund.id : intent.id;
  const refund = await ingest(order, options.refundEventType ?? "refund.succeeded", callbackRefundId, providerRefundId);
  const settle = vi.fn((input: Parameters<typeof applyRefundSettlement>[1]) => applyRefundSettlement(sql, input));
  const reconciliation = createRefundReconciliationService({
    repository: new PostgresRefundReconciliationRepository(sql), provider, settle, storeId,
  });
  return {
    ...order, refundId: intent.id, paymentInboxId: payment.inboxId, refundInboxId: refund.inboxId,
    original, originalSource, provider, providerTicketId, providerRefundId, command, reconciliation, settle,
  };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

async function assertSettled(item: Fixture) {
  const rows = await sql`
    select o.status as order_status, r.status as refund_status, r.provider_write_state,
      r.provider_write_attempt_count, r.provider_ticket_id, b.quantity_available,
      b.quantity_reserved, b.quantity_consumed, b.quantity_revoked, b.refund_locked
    from payment_orders o join refund_intents r on r.order_id = o.id
    join entitlement_batches b on b.order_id = o.id where o.id = ${item.orderId}
  `;
  expect(rows[0]).toEqual({
    order_status: "refunded", refund_status: "succeeded", provider_write_state: "confirmed",
    provider_write_attempt_count: 1, provider_ticket_id: item.providerTicketId,
    quantity_available: 0, quantity_reserved: 0, quantity_consumed: 0, quantity_revoked: 1, refund_locked: false,
  });
  const ledger = await sql`select action, count(*)::int as entries, sum(quantity)::int as quantity
    from entitlement_ledger where order_id = ${item.orderId} group by action order by action`;
  expect([...ledger]).toEqual([{ action: "grant", entries: 1, quantity: 1 }, { action: "revoke", entries: 1, quantity: 1 }]);
  expect(await sourceSnapshot(item.original.orderId)).toEqual(item.originalSource);
  expect((await loadPostgresEntitlementBalance(sql, item.userId)).available).toBe(1);
  await expect(item.command.execute(item.refundId, "local-dispatcher")).resolves.toEqual({ outcome: "read_only" });
  expect(item.provider.requestRefund).toHaveBeenCalledTimes(1);
}

async function legacyFixture(quarantined = true, options: { missingGrant?: boolean } = {}) {
  const item = await fixture(options);
  // Reproduce the shipped pre-fix consumer, rather than inventing a revoked ledger.
  await expect(legacyRepository.processInbox(item.refundInboxId)).resolves.toMatchObject({ outcome: "revoked" });
  if (quarantined) {
    // The historical quarantine is seeded ONLY in this temporary localhost database.
    await sql`update refund_intents set status = 'reconciliation_required', last_error_code = ${legacyError},
      next_reconcile_at = null, reconcile_attempt_count = 1 where id = ${item.refundId}`;
    await sql`insert into audit_events (id, category, action, entity_type, entity_id, payload)
      values (${randomUUID()}, 'reconcile', 'refund_settlement_financial_review', 'refund_intent',
        ${item.refundId}, ${JSON.stringify({ source: "provider_read", orderId: item.orderId, reason: legacyError })}::jsonb)`;
  }
  const before = await sourceSnapshot(item.orderId);
  return { ...item, before };
}

async function assertRecoveryClosed(item: Fixture) {
  await item.reconciliation.run();
  const status = await sql`select status, provider_refund_id, provider_write_attempt_count from refund_intents where id = ${item.refundId}`;
  expect(status[0]?.status).not.toBe("succeeded");
  expect(status[0]?.provider_refund_id).toBeNull();
  expect(status[0]?.provider_write_attempt_count).toBe(1);
  expect(await sourceSnapshot(item.original.orderId)).toEqual(item.originalSource);
  expect(item.provider.requestRefund).toHaveBeenCalledTimes(1);
}

describe("actual durable outbox workflow refund terminal convergence", () => {
  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", databaseURL);
    await migrate(db, { migrationsFolder: "drizzle" });
  });
  beforeEach(async () => {
    // Other serial suites share this LOCAL cluster; isolate due work, never real state.
    await sql`update payment_outbox set available_at = now() + interval '1 hour' where status in ('pending', 'failed')`;
    await sql`update refund_intents set next_reconcile_at = now() + interval '1 hour'
      where status in ('processing', 'reconciliation_required')`;
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await closeCommercialDatabaseConnection();
    await sql.end({ timeout: 5 });
  });

  it("settles the intent through the actual workflow consumer and preserves the dispatch ticket", async () => {
    const item = await fixture();
    await expect(dispatchPendingPaymentOutboxStep(item.refundInboxId)).resolves.toMatchObject({ status: "completed" });
    await assertSettled(item);
    const before = await sourceSnapshot(item.orderId);
    await dispatchPendingPaymentOutboxStep(item.refundInboxId);
    await item.reconciliation.run();
    expect(await sourceSnapshot(item.orderId)).toEqual(before);
    expect(item.provider.getRefundSettlement).not.toHaveBeenCalled();
  });

  it("is exactly-once when reconciliation wins before the webhook consumer", async () => {
    const item = await fixture();
    await expect(item.reconciliation.run()).resolves.toMatchObject({ settled: 1, leaseLost: 0 });
    await dispatchPendingPaymentOutboxStep(item.refundInboxId);
    await assertSettled(item);
  });

  it("settles refund.failed through the actual consumer without any revoke", async () => {
    const item = await fixture({ refundEventType: "refund.failed" });
    await dispatchPendingPaymentOutboxStep(item.refundInboxId);
    const state = await sourceSnapshot(item.orderId);
    expect(state.order[0]?.status).toBe("paid");
    expect(state.refund[0]).toMatchObject({
      status: "failed", provider_write_state: "confirmed", provider_write_attempt_count: 1,
      provider_ticket_id: item.providerTicketId,
    });
    expect(state.batch[0]).toMatchObject({ quantity_available: 1, quantity_revoked: 0, refund_locked: false });
    expect(state.ledger.map(entry => entry.action)).toEqual(["grant"]);
    expect(await sourceSnapshot(item.original.orderId)).toEqual(item.originalSource);
    expect((await loadPostgresEntitlementBalance(sql, item.userId)).available).toBe(2);
    await dispatchPendingPaymentOutboxStep(item.refundInboxId);
    expect(await sourceSnapshot(item.orderId)).toEqual(state);
    expect(item.provider.requestRefund).toHaveBeenCalledTimes(1);
  });

  it.each(["unknown", "malformed", "foreign"] as const)(
    "fails closed on an explicit %s refund correlation without guessing or touching the original source", async (correlationFault) => {
      const item = await fixture({ correlationFault });
      await dispatchPendingPaymentOutboxStep(item.refundInboxId);
      const state = await sourceSnapshot(item.orderId);
      expect(state.refund[0]?.status).not.toBe("succeeded");
      expect(state.batch[0]).toMatchObject({ quantity_available: 1, quantity_revoked: 0 });
      expect(state.ledger.map(entry => entry.action)).toEqual(["grant"]);
      expect(await sourceSnapshot(item.original.orderId)).toEqual(item.originalSource);
      expect(item.provider.requestRefund).toHaveBeenCalledTimes(1);
    },
  );

  it("lets the actual webhook consumer win while a reconciliation provider READ is in flight", async () => {
    const item = await fixture();
    const evidence = await item.provider.getRefundSettlement();
    item.provider.getRefundSettlement.mockClear();
    item.provider.getRefundSettlement.mockImplementationOnce(async () => {
      await dispatchPendingPaymentOutboxStep(item.refundInboxId);
      return evidence;
    });
    await expect(item.reconciliation.run()).resolves.toMatchObject({ settled: 0, leaseLost: 1 });
    await assertSettled(item);
  });

  it("keeps concurrent workflow/reconciliation execution exactly-once", async () => {
    const item = await fixture();
    await Promise.all([dispatchPendingPaymentOutboxStep(item.refundInboxId), item.reconciliation.run()]);
    await assertSettled(item);
  });

  it.each([false, true])("recovers a legacy already-revoked intent (quarantined=%s) without a second revoke", async (quarantined) => {
    const item = await legacyFixture(quarantined);
    const historicalAudit = await sql`select * from audit_events where entity_id = ${item.refundId} order by id`;
    const inboxBefore = await sql`select * from payment_webhook_inbox where id = ${item.refundInboxId}`;
    await expect(item.reconciliation.run()).resolves.toMatchObject({ settled: 1 });
    await assertSettled(item);
    const after = await sourceSnapshot(item.orderId);
    expect(after.order).toEqual(item.before.order);
    expect(after.ledger).toEqual(item.before.ledger);
    expect(after.refund[0]?.provider_refund_id).toBe(item.providerRefundId);
    expect(await sql`select * from payment_webhook_inbox where id = ${item.refundInboxId}`).toEqual(inboxBefore);
    const audit = await sql`select * from audit_events where entity_id = ${item.refundId} order by id`;
    for (const entry of historicalAudit) expect(audit).toContainEqual(entry);
    const recovered = audit.filter((entry) => entry.action === "refund_terminal_recovered");
    expect(recovered).toHaveLength(1);
    expect(recovered[0].payload).toMatchObject({
      source: "provider_read", orderId: item.orderId, providerRefundId: item.providerRefundId,
      existingRevokeLedgerId: item.before.ledger.find((entry) => entry.action === "revoke")?.id,
      quantityRevoked: 0, providerWriteAttemptCount: 1, resolvedFinancialReviewIds: [],
    });
    expect(await sql`select id from payment_financial_reviews where order_id = ${item.orderId}`).toHaveLength(0);
    await expect(item.reconciliation.run()).resolves.toMatchObject({ claimed: 0, settled: 0 });
    await dispatchPendingPaymentOutboxStep(item.refundInboxId);
    expect(await sourceSnapshot(item.orderId)).toEqual(after);
    expect(item.provider.getRefundSettlement).toHaveBeenCalledTimes(1);
  });

  it("allows only one concurrent reconciliation to recover the original legacy revocation", async () => {
    const item = await legacyFixture();
    const results = await Promise.all([
      item.reconciliation.run(), item.reconciliation.run(), dispatchPendingPaymentOutboxStep(item.refundInboxId),
    ]);
    expect(results.slice(0, 2).reduce((total, result) => total + ("settled" in result ? result.settled : 0), 0)).toBe(1);
    await assertSettled(item);
    const after = await sourceSnapshot(item.orderId);
    expect(after.order).toEqual(item.before.order);
    expect(after.ledger).toEqual(item.before.ledger);
    expect(item.provider.getRefundSettlement).toHaveBeenCalledTimes(1);
    const audit = await sql`select id from audit_events where entity_id = ${item.refundId} and action = 'refund_terminal_recovered'`;
    expect(audit).toHaveLength(1);
  });

  it("resolves only the matching convergence review while retaining all historical callback evidence", async () => {
    const item = await legacyFixture();
    const reviewId = randomUUID();
    await sql`insert into payment_financial_reviews (id, order_id, inbox_id, reason_code, status)
      values (${reviewId}, ${item.orderId}, ${item.refundInboxId}, ${legacyError}, 'open')`;
    await sql`update payment_webhook_inbox set status = 'financial_review', last_error_code = ${legacyError}
      where id = ${item.refundInboxId}`;
    await sql`update payment_outbox set topic = 'financial_review', last_error_code = ${legacyError}
      where inbox_id = ${item.refundInboxId}`;
    const callbackBefore = await sql`select * from payment_webhook_inbox where id = ${item.refundInboxId}`;
    await item.reconciliation.run();
    await assertSettled(item);
    const reviews = await sql`select id, reason_code, status, resolved_at from payment_financial_reviews where id = ${reviewId}`;
    expect(reviews[0]).toMatchObject({ id: reviewId, reason_code: legacyError, status: "resolved" });
    expect(Number.isFinite(new Date(String(reviews[0]?.resolved_at)).getTime())).toBe(true);
    expect(await sql`select * from payment_webhook_inbox where id = ${item.refundInboxId}`).toEqual(callbackBefore);
  });

  it.each([
    { name: "missing provider refund ID", evidence: { status: "succeeded", providerRefundId: null } },
    { name: "wrong provider refund ID", evidence: { status: "succeeded", providerRefundId: "REF_other" } },
    { name: "wrong ticket", evidence: { status: "succeeded", providerTicketId: "TKT_other" } },
    { name: "amount mismatch", evidence: { status: "succeeded", amountMinor: 298 } },
    { name: "provider contract error", evidence: { status: "contract_error" } },
    { name: "multiple provider records", evidence: { status: "ambiguous" } },
    { name: "no provider records", evidence: { status: "not_found" } },
    { name: "provider still processing", evidence: { status: "found_processing" } },
  ])("fails closed for $name despite the order already being refunded", async ({ evidence }) => {
    const item = await legacyFixture();
    item.provider.getRefundSettlement.mockResolvedValue(Object.assign({
      status: "succeeded", providerTicketId: item.providerTicketId, providerRefundId: item.providerRefundId,
      amountMinor: 299, currency: "USD",
    }, evidence));
    const ledgerBefore = await sourceSnapshot(item.orderId);
    await assertRecoveryClosed(item);
    expect((await sourceSnapshot(item.orderId)).ledger).toEqual(ledgerBefore.ledger);
  });

  it.each([
    { name: "refund intent correlation", patch: { refundTicketMerchantExternalId: randomUUID() } },
    { name: "missing refund correlation", patch: { refundTicketMerchantExternalId: null } },
    { name: "buyer identity", patch: { merchantProvidedBuyerIdentity: "other-user" } },
    { name: "internal order", patch: { internalOrderId: randomUUID() } },
    { name: "provider payment", patch: { providerPaymentId: "PAY_other" } },
    { name: "provider order", patch: { providerOrderId: "ORD_other" } },
    { name: "provider product", patch: { providerProductId: "PROD_other" } },
    { name: "amount", patch: { amountMinor: 298 } },
    { name: "currency", patch: { currency: "EUR" } },
    { name: "tax", patch: { taxAmount: "0.01" } },
    { name: "total", patch: { total: "3.00" } },
  ])("does not recover across a durable callback $name conflict", async ({ patch }) => {
    const item = await legacyFixture();
    const rows = await sql`select normalized_payload from payment_webhook_inbox where id = ${item.refundInboxId}`;
    const event = { ...rows[0].normalized_payload, ...patch } as NormalizedWaffoWebhook;
    event.canonicalPayloadSha256 = canonicalWaffoPayloadHash(event);
    await expect(ingestionRepository.recordVerifiedEvent(event)).rejects.toThrow("WEBHOOK_BUSINESS_EVENT_CONFLICT");
    await assertRecoveryClosed(item);
  });

  it.each(["signature", "hash", "grant", "revoke", "ledger quantity", "ledger source"])(
    "preserves the immutable original %s guard during recovery", async (fault) => {
      const item = await legacyFixture();
      const immutableInbox = "IMMUTABLE_PAYMENT_INBOX_IDENTITY";
      const immutableLedger = "IMMUTABLE_ENTITLEMENT_LEDGER";
      if (fault === "signature") await expect(sql`update payment_webhook_inbox set signature_verified_at = null where id = ${item.refundInboxId}`).rejects.toThrow(immutableInbox);
      if (fault === "hash") await expect(sql`update payment_webhook_inbox set canonical_payload_sha256 = ${"0".repeat(64)} where id = ${item.refundInboxId}`).rejects.toThrow(immutableInbox);
      if (fault === "grant" || fault === "revoke") await expect(sql`delete from entitlement_ledger where order_id = ${item.orderId} and action = ${fault}`).rejects.toThrow(immutableLedger);
      if (fault === "ledger quantity") await expect(sql`update entitlement_ledger set quantity = 2 where order_id = ${item.orderId} and action = 'revoke'`).rejects.toThrow(immutableLedger);
      if (fault === "ledger source") await expect(sql`update entitlement_ledger set webhook_inbox_id = ${item.paymentInboxId} where order_id = ${item.orderId} and action = 'revoke'`).rejects.toThrow(immutableLedger);
      await item.reconciliation.run();
      await assertSettled(item);
      expect((await sourceSnapshot(item.orderId)).ledger).toEqual(item.before.ledger);
    },
  );

  it("fails closed for a missing original grant instead of inventing one", async () => {
    const item = await legacyFixture(true, { missingGrant: true });
    await assertRecoveryClosed(item);
  });

  it.each(["webhook only", "missing lease", "wrong store"])(
    "requires the formal provider-read recovery authority: %s", async (fault) => {
      const item = await legacyFixture();
      item.settle.mockImplementation((input) => applyRefundSettlement(sql, {
        ...input,
        ...(fault === "webhook only" ? { source: "webhook" as const, webhookInboxId: item.refundInboxId } : {}),
        ...(fault === "missing lease" ? { reconcileLeaseToken: undefined } : {}),
        ...(fault === "wrong store" ? { storeId: "STO_other" } : {}),
      }));
      await assertRecoveryClosed(item);
    },
  );

  it.each(["missing revoke", "missing signed source", "wrong quantity"])(
    "fails closed for initially incomplete history: %s", async (fault) => {
      const item = await fixture();
      await sql`update payment_orders set status = 'refunded', refunded_at = now() where id = ${item.orderId}`;
      await sql`update entitlement_batches set quantity_available = 0, quantity_revoked = 1 where order_id = ${item.orderId}`;
      await sql`update payment_webhook_inbox set status = 'processed', processed_at = now() where id = ${item.refundInboxId}`;
      await sql`update payment_outbox set status = 'completed', completed_at = now() where inbox_id = ${item.refundInboxId}`;
      if (fault !== "missing revoke") {
        await sql`insert into entitlement_ledger (id, batch_id, order_id, webhook_inbox_id, action, quantity, business_key)
          select ${randomUUID()}, b.id, b.order_id, ${fault === "missing signed source" ? null : item.refundInboxId},
            'revoke', ${fault === "wrong quantity" ? 2 : 1}, ${`revoke:${item.orderId}`}
          from entitlement_batches b where b.order_id = ${item.orderId}`;
      }
      await assertRecoveryClosed(item);
    },
  );

  it.each(["batch", "other review"])("fails closed for inconsistent %s", async (fault) => {
    const item = await legacyFixture();
    if (fault === "batch") await sql`update entitlement_batches set quantity_available = 1, quantity_revoked = 0 where order_id = ${item.orderId}`;
    if (fault === "other review") await sql`insert into payment_financial_reviews (id, order_id, inbox_id, reason_code, status)
      values (${randomUUID()}, ${item.orderId}, ${item.refundInboxId}, 'PAYMENT_BUYER_IDENTITY_MISMATCH', 'open')`;
    await assertRecoveryClosed(item);
    if (fault === "other review") {
      const reviews = await sql`select status from payment_financial_reviews where order_id = ${item.orderId}`;
      expect(reviews[0]?.status).toBe("open");
    }
  });
});
