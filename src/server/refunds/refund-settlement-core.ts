import { randomUUID } from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import { canonicalWaffoPayloadHash, type NormalizedWaffoWebhook } from "@/server/payments/waffo-webhook";

type Row = Record<string, unknown>;

type RefundSettlementInput = {
  refundId: string;
  orderId: string;
  environment: "test" | "prod";
  providerOrderId: string;
  providerPaymentId: string;
  amountMinor: number;
  currency: "USD";
  providerTicketId: string | null;
  providerRefundId: string | null;
  status: "succeeded" | "failed";
  source: "provider_read" | "webhook";
  storeId?: string;
  webhookInboxId: string | null;
  reconcileLeaseToken?: string;
  now: Date;
};

export type RefundSettlementResult = {
  outcome: "succeeded" | "failed" | "already_settled" | "financial_review";
};

function nullableString(value: unknown): string | null {
  return value == null ? null : String(value);
}

function referenceCompatible(existing: unknown, incoming: string | null): boolean {
  if (incoming == null) return true;
  const current = nullableString(existing);
  return current == null || current === incoming;
}

const LEGACY_UNSETTLED_REFUND = "REFUND_ORDER_ALREADY_REFUNDED_WITHOUT_INTENT_SETTLEMENT";

function signedSourceMatches(inbox: Row, order: Row, input: RefundSettlementInput, eventType: "order.completed" | "refund.succeeded"): boolean {
  const event = inbox.normalized_payload as NormalizedWaffoWebhook | null;
  if (!event || typeof event !== "object" || Array.isArray(event)) return false;
  const convergenceReview = eventType === "refund.succeeded"
    && String(inbox.status) === "financial_review"
    && inbox.last_error_code === LEGACY_UNSETTLED_REFUND
    && inbox.outbox_last_error_code === LEGACY_UNSETTLED_REFUND;
  const processed = String(inbox.status) === "processed"
    && inbox.last_error_code == null && inbox.outbox_last_error_code == null;
  return (processed || convergenceReview)
    && inbox.signature_verified_at != null && inbox.processed_at != null
    && String(inbox.outbox_status) === "completed" && inbox.outbox_completed_at != null
    && String(inbox.outbox_order_id) === input.orderId
    && String(inbox.provider) === "waffo" && event.provider === "waffo"
    && String(inbox.provider_environment) === input.environment && event.providerEnvironment === input.environment
    && String(inbox.event_type) === eventType && event.eventType === eventType
    && String(inbox.event_id) === event.eventId
    && event.eventId === (eventType === "order.completed" ? input.providerPaymentId : input.providerRefundId)
    && String(inbox.delivery_id) === event.deliveryId
    && String(inbox.store_id) === input.storeId && event.storeId === input.storeId
    && String(inbox.linked_order_id) === input.orderId && String(inbox.order_merchant_external_id) === input.orderId
    && event.internalOrderId === input.orderId && event.orderMerchantExternalId === input.orderId
    && event.merchantProvidedBuyerIdentity === String(order.user_id)
    && event.providerOrderId === input.providerOrderId && event.providerPaymentId === input.providerPaymentId
    && event.productKey === String(order.product_key) && event.providerProductId === String(order.provider_product_id)
    && event.amountMinor === input.amountMinor && event.currency === input.currency
    && /^0(?:\.0{1,2})?$/.test(event.taxAmount)
    && event.total === (input.amountMinor / 100).toFixed(2)
    && event.refundTicketMerchantExternalId === (eventType === "order.completed" ? null : input.refundId)
    && event.supported === true && event.manualReviewReason === null
    && /^[a-f0-9]{64}$/.test(String(inbox.payload_sha256)) && event.payloadSha256 === inbox.payload_sha256
    && event.canonicalPayloadSha256 === inbox.canonical_payload_sha256
    && canonicalWaffoPayloadHash(event) === inbox.canonical_payload_sha256;
}

async function recoverAlreadyRevokedRefund(
  transaction: TransactionSql,
  order: Row,
  refund: Row,
  input: RefundSettlementInput,
): Promise<RefundSettlementResult> {
  // This is not a second refund/revoke path. Only the authenticated provider-read
  // consumer may reconcile the exact already-applied, signed legacy revocation.
  const reject = () => markFinancialReview(transaction, input, LEGACY_UNSETTLED_REFUND);
  if (input.source !== "provider_read" || !input.storeId || !input.reconcileLeaseToken
    || !input.providerTicketId || !input.providerRefundId
    || !["processing", "reconciliation_required"].includes(String(refund.status))
    || String(refund.auto_screen) !== "clear"
    || String(refund.provider_write_state) !== "confirmed" || Number(refund.provider_write_attempt_count) !== 1
    || String(refund.refund_ticket_merchant_external_id) !== input.refundId
    || String(refund.provider_ticket_id) !== input.providerTicketId
    || refund.provider_dispatched_at == null || order.paid_at == null || order.refunded_at == null
    || (refund.last_error_code != null && refund.last_error_code !== LEGACY_UNSETTLED_REFUND)) return reject();

  const batches = await transaction`
    select * from entitlement_batches where order_id = ${input.orderId} limit 1 for update
  ` as Row[];
  const batch = batches[0];
  if (!batch || String(batch.user_id) !== String(order.user_id)
    || Number(batch.quantity_total) !== Number(order.quantity)
    || Number(batch.quantity_available) !== 0 || Number(batch.quantity_reserved) !== 0
    || Number(batch.quantity_consumed) !== 0 || Number(batch.quantity_revoked) !== Number(batch.quantity_total)) return reject();

  // Ledger and inbox identity are immutable. Read them without locking inboxes
  // ahead of the order, which would invert the existing settlement lock order.
  const ledger = await transaction`
    select * from entitlement_ledger where order_id = ${input.orderId} or batch_id = ${String(batch.id)}
  ` as Row[];
  const grant = ledger.find(entry => entry.action === "grant");
  const revoke = ledger.find(entry => entry.action === "revoke");
  if (ledger.length !== 2 || !grant || !revoke || !grant.webhook_inbox_id || !revoke.webhook_inbox_id
    || ledger.some(entry => String(entry.order_id) !== input.orderId || String(entry.batch_id) !== String(batch.id)
      || Number(entry.quantity) !== Number(batch.quantity_total) || entry.business_key !== `${String(entry.action)}:${input.orderId}`)) return reject();

  const inboxes = await transaction`
    select i.*, o.status as outbox_status, o.order_id as outbox_order_id,
      o.last_error_code as outbox_last_error_code, o.completed_at as outbox_completed_at
    from payment_webhook_inbox i join payment_outbox o on o.inbox_id = i.id
    where i.id in (${String(grant.webhook_inbox_id)}, ${String(revoke.webhook_inbox_id)})
  ` as Row[];
  const paymentInbox = inboxes.find(inbox => String(inbox.id) === String(grant.webhook_inbox_id));
  const refundInbox = inboxes.find(inbox => String(inbox.id) === String(revoke.webhook_inbox_id));
  if (inboxes.length !== 2 || !paymentInbox || !refundInbox
    || !signedSourceMatches(paymentInbox, order, input, "order.completed")
    || !signedSourceMatches(refundInbox, order, input, "refund.succeeded")) return reject();

  const conflicts = await transaction`
    select id from payment_webhook_conflicts
    where existing_order_id = ${input.orderId} or incoming_order_id = ${input.orderId}
      or existing_inbox_id in (${String(paymentInbox.id)}, ${String(refundInbox.id)})
      or incoming_inbox_id in (${String(paymentInbox.id)}, ${String(refundInbox.id)}) limit 1
  ` as Row[];
  const reviews = await transaction`
    select id, order_id, inbox_id, reason_code from payment_financial_reviews
    where status = 'open' and (order_id = ${input.orderId}
      or inbox_id in (${String(paymentInbox.id)}, ${String(refundInbox.id)}))
  ` as Row[];
  if (conflicts.length || reviews.some(review => String(review.order_id) !== input.orderId
    || String(review.inbox_id) !== String(refundInbox.id)
    || review.reason_code !== LEGACY_UNSETTLED_REFUND)) return reject();

  await transaction`
    update refund_intents
    set status = 'succeeded', provider_refund_id = ${input.providerRefundId},
        next_reconcile_at = null, reconcile_lease_token = null, reconcile_lease_expires_at = null,
        last_error_code = null, updated_at = ${input.now.toISOString()}
    where id = ${input.refundId}
  `;
  await transaction`
    update entitlement_batches set refund_locked = false, updated_at = ${input.now.toISOString()}
    where id = ${String(batch.id)} and refund_locked = true
  `;
  const resolved = await transaction`
    update payment_financial_reviews set status = 'resolved', resolved_at = ${input.now.toISOString()},
      updated_at = ${input.now.toISOString()}
    where order_id = ${input.orderId} and inbox_id = ${String(refundInbox.id)}
      and reason_code = ${LEGACY_UNSETTLED_REFUND} and status = 'open' returning id
  ` as Row[];
  await transaction`
    insert into audit_events (id, category, action, entity_type, entity_id, payload, created_at)
    values (${randomUUID()}, 'reconcile', 'refund_terminal_recovered', 'refund_intent', ${input.refundId},
      ${JSON.stringify({
        source: input.source, orderId: input.orderId, providerTicketId: input.providerTicketId,
        providerRefundId: input.providerRefundId, providerWriteAttemptCount: Number(refund.provider_write_attempt_count),
        previousIntentStatus: String(refund.status), previousErrorCode: nullableString(refund.last_error_code),
        grantLedgerId: String(grant.id), existingRevokeLedgerId: String(revoke.id),
        paymentInboxId: String(paymentInbox.id), refundInboxId: String(refundInbox.id),
        paymentPayloadSha256: String(paymentInbox.payload_sha256), refundPayloadSha256: String(refundInbox.payload_sha256),
        refundCanonicalPayloadSha256: String(refundInbox.canonical_payload_sha256),
        existingQuantityRevoked: Number(batch.quantity_revoked), quantityRevoked: 0,
        resolvedFinancialReviewIds: resolved.map(review => String(review.id)),
      })}::jsonb, ${input.now.toISOString()})
  `;
  return { outcome: "succeeded" };
}

async function markFinancialReview(
  transaction: TransactionSql,
  input: RefundSettlementInput,
  reason: string,
  options: { preserveRefundStatus?: boolean } = {},
): Promise<RefundSettlementResult> {
  if (options.preserveRefundStatus) {
    await transaction`
      update refund_intents
      set last_error_code = ${reason},
          next_reconcile_at = null,
          reconcile_lease_token = null,
          reconcile_lease_expires_at = null,
          updated_at = ${input.now.toISOString()}
      where id = ${input.refundId}
    `;
  } else {
    await transaction`
      update refund_intents
      set status = 'reconciliation_required',
          last_error_code = ${reason},
          next_reconcile_at = null,
          reconcile_lease_token = null,
          reconcile_lease_expires_at = null,
          updated_at = ${input.now.toISOString()}
      where id = ${input.refundId}
    `;
  }
  await transaction`
    update entitlement_batches
    set refund_locked = true,
        updated_at = ${input.now.toISOString()}
    where order_id = ${input.orderId}
      and quantity_revoked < quantity_total
  `;
  await transaction`
    update payment_orders
    set status = case when status = 'refunded' then status else 'financial_review' end,
        updated_at = ${input.now.toISOString()}
    where id = ${input.orderId}
  `;
  if (input.webhookInboxId) {
    await transaction`
      insert into payment_financial_reviews (
        id, order_id, inbox_id, reason_code, status, created_at, updated_at
      ) values (
        ${randomUUID()}, ${input.orderId}, ${input.webhookInboxId}, ${reason},
        'open', ${input.now.toISOString()}, ${input.now.toISOString()}
      ) on conflict (inbox_id) do nothing
    `;
  }
  await transaction`
    insert into audit_events (
      id, category, action, entity_type, entity_id, payload, created_at
    ) values (
      ${randomUUID()}, 'reconcile', 'refund_settlement_financial_review',
      'refund_intent', ${input.refundId}, ${JSON.stringify({
        source: input.source,
        orderId: input.orderId,
        reason,
      })}::jsonb, ${input.now.toISOString()}
    )
  `;
  return { outcome: "financial_review" };
}

function settlementIdentityMatches(order: Row, refund: Row, input: RefundSettlementInput): boolean {
  return String(order.id) === input.orderId
    && String(refund.order_id) === input.orderId
    && String(order.user_id) === String(refund.user_id)
    && String(order.provider) === "waffo"
    && String(order.provider_environment) === input.environment
    && String(refund.provider_environment) === input.environment
    && String(order.provider_order_id ?? "") === input.providerOrderId
    && String(order.provider_payment_id ?? "") === input.providerPaymentId
    && Number(order.amount_minor) === input.amountMinor
    && Number(refund.requested_minor) === input.amountMinor
    && String(order.currency) === input.currency
    && String(refund.currency) === input.currency;
}

async function fillProviderReferences(
  transaction: TransactionSql,
  refund: Row,
  input: RefundSettlementInput,
): Promise<boolean> {
  if (!referenceCompatible(refund.provider_ticket_id, input.providerTicketId)
    || !referenceCompatible(refund.provider_refund_id, input.providerRefundId)) {
    return false;
  }
  const ticket = input.providerTicketId ?? nullableString(refund.provider_ticket_id);
  const providerRefund = input.providerRefundId ?? nullableString(refund.provider_refund_id);
  await transaction`
    update refund_intents
    set provider_ticket_id = ${ticket},
        provider_refund_id = ${providerRefund},
        updated_at = ${input.now.toISOString()}
    where id = ${input.refundId}
  `;
  return true;
}

export async function applyRefundSettlement(
  sql: Sql,
  input: RefundSettlementInput,
): Promise<RefundSettlementResult> {
  if (!input.refundId || !input.orderId || !input.providerOrderId || !input.providerPaymentId) {
    throw new Error("REFUND_SETTLEMENT_INVALID");
  }
  if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0 || input.currency !== "USD") {
    throw new Error("REFUND_SETTLEMENT_INVALID");
  }
  if (!Number.isFinite(input.now.getTime())) throw new Error("REFUND_SETTLEMENT_INVALID");

  return sql.begin(async (transaction) => {
    const orderRows = await transaction`
      select * from payment_orders where id = ${input.orderId} limit 1 for update
    ` as Row[];
    const order = orderRows[0];
    if (!order) throw new Error("REFUND_ORDER_NOT_FOUND");

    const refundRows = await transaction`
      select * from refund_intents where id = ${input.refundId} and order_id = ${input.orderId}
      limit 1 for update
    ` as Row[];
    const refund = refundRows[0];
    if (!refund) throw new Error("REFUND_INTENT_NOT_FOUND");
    if (input.reconcileLeaseToken !== undefined
      && String(refund.reconcile_lease_token ?? "") !== input.reconcileLeaseToken) {
      throw new Error("REFUND_RECONCILE_LEASE_LOST");
    }

    if (!settlementIdentityMatches(order, refund, input)) {
      return markFinancialReview(transaction, input, "REFUND_SETTLEMENT_IDENTITY_MISMATCH");
    }
    if (!referenceCompatible(refund.provider_ticket_id, input.providerTicketId)
      || !referenceCompatible(refund.provider_refund_id, input.providerRefundId)) {
      return markFinancialReview(transaction, input, "REFUND_PROVIDER_REFERENCE_CONFLICT");
    }

    const currentStatus = String(refund.status);
    if (currentStatus === "succeeded") {
      if (input.status !== "succeeded") {
        return markFinancialReview(
          transaction,
          input,
          "REFUND_SETTLEMENT_STATUS_CONFLICT",
          { preserveRefundStatus: true },
        );
      }
      const filled = await fillProviderReferences(transaction, refund, input);
      if (!filled) return markFinancialReview(transaction, input, "REFUND_PROVIDER_REFERENCE_CONFLICT");
      return { outcome: "already_settled" };
    }
    if (currentStatus === "failed") {
      if (input.status !== "failed") {
        return markFinancialReview(
          transaction,
          input,
          "REFUND_SETTLEMENT_STATUS_CONFLICT",
          { preserveRefundStatus: true },
        );
      }
      const filled = await fillProviderReferences(transaction, refund, input);
      if (!filled) return markFinancialReview(transaction, input, "REFUND_PROVIDER_REFERENCE_CONFLICT");
      return { outcome: "already_settled" };
    }

    if (refund.approved_at == null) {
      return markFinancialReview(transaction, input, "REFUND_SETTLEMENT_NOT_APPROVED");
    }

    if (String(order.status) === "refunded") {
      if (input.status !== "succeeded") {
        return markFinancialReview(transaction, input, "REFUND_SETTLEMENT_STATUS_CONFLICT");
      }
      return recoverAlreadyRevokedRefund(transaction, order, refund, input);
    }

    if (input.status === "failed") {
      await transaction`
        update entitlement_batches
        set refund_locked = false,
            updated_at = ${input.now.toISOString()}
        where order_id = ${input.orderId}
      `;
      await transaction`
        update refund_intents
        set provider_write_state = 'confirmed',
            provider_ticket_id = ${input.providerTicketId ?? nullableString(refund.provider_ticket_id)},
            provider_refund_id = ${input.providerRefundId ?? nullableString(refund.provider_refund_id)},
            status = 'failed',
            next_reconcile_at = null,
            reconcile_lease_token = null,
            reconcile_lease_expires_at = null,
            last_error_code = 'REFUND_PROVIDER_REPORTED_FAILED',
            updated_at = ${input.now.toISOString()}
        where id = ${input.refundId}
      `;
      await transaction`
        insert into audit_events (
          id, category, action, entity_type, entity_id, payload, created_at
        ) values (
          ${randomUUID()}, 'reconcile', 'refund_settlement_failed', 'refund_intent',
          ${input.refundId}, ${JSON.stringify({ source: input.source, orderId: input.orderId })}::jsonb,
          ${input.now.toISOString()}
        )
      `;
      return { outcome: "failed" };
    }

    if (String(order.status) !== "paid" && String(order.status) !== "financial_review") {
      return markFinancialReview(transaction, input, "REFUND_ORDER_STATE_INVALID");
    }

    const batchRows = await transaction`
      select * from entitlement_batches where order_id = ${input.orderId} limit 1 for update
    ` as Row[];
    const batch = batchRows[0];
    if (!batch) return markFinancialReview(transaction, input, "REFUND_ENTITLEMENT_SOURCE_UNAVAILABLE");

    const providerInitiatedSettlement =
      Number(refund.provider_write_attempt_count) === 0
      && String(refund.provider_write_state) === "not_started"
      && String(refund.screen_reason) === "PROVIDER_INITIATED";
    if (providerInitiatedSettlement && batch.refund_locked !== true) {
      await transaction`
        update entitlement_batches
        set refund_locked = true, updated_at = ${input.now.toISOString()}
        where id = ${String(batch.id)}
      `;
    }

    if (
      (batch.refund_locked !== true && !providerInitiatedSettlement)
      || Number(batch.quantity_available) !== Number(batch.quantity_total)
      || Number(batch.quantity_reserved) !== 0
      || Number(batch.quantity_consumed) !== 0
      || Number(batch.quantity_revoked) !== 0
    ) {
      return markFinancialReview(transaction, input, "REFUND_ENTITLEMENTS_NOT_FULLY_AVAILABLE");
    }

    const quantity = Number(batch.quantity_total);
    await transaction`
      update entitlement_batches
      set quantity_available = 0,
          quantity_revoked = ${quantity},
          refund_locked = false,
          updated_at = ${input.now.toISOString()}
      where id = ${String(batch.id)}
    `;
    await transaction`
      insert into entitlement_ledger (
        id, batch_id, order_id, webhook_inbox_id, action, quantity, business_key, created_at
      ) values (
        ${randomUUID()}, ${String(batch.id)}, ${input.orderId}, ${input.webhookInboxId},
        'revoke', ${quantity}, ${`revoke:${input.orderId}`}, ${input.now.toISOString()}
      ) on conflict (business_key) do nothing
    `;
    await transaction`
      update payment_orders
      set status = 'refunded', refunded_at = coalesce(refunded_at, ${input.now.toISOString()}), updated_at = ${input.now.toISOString()}
      where id = ${input.orderId}
    `;
    await transaction`
      update refund_intents
      set provider_write_state = 'confirmed',
          provider_ticket_id = ${input.providerTicketId ?? nullableString(refund.provider_ticket_id)},
          provider_refund_id = ${input.providerRefundId ?? nullableString(refund.provider_refund_id)},
          status = 'succeeded',
          next_reconcile_at = null,
          reconcile_lease_token = null,
          reconcile_lease_expires_at = null,
          last_error_code = null,
          updated_at = ${input.now.toISOString()}
      where id = ${input.refundId}
    `;
    await transaction`
      insert into audit_events (
        id, category, action, entity_type, entity_id, payload, created_at
      ) values (
        ${randomUUID()}, 'reconcile', 'refund_settlement_succeeded', 'refund_intent',
        ${input.refundId}, ${JSON.stringify({
          source: input.source,
          orderId: input.orderId,
          quantityRevoked: quantity,
        })}::jsonb, ${input.now.toISOString()}
      )
    `;
    return { outcome: "succeeded" };
  });
}
