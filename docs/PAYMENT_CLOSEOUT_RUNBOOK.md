# Quick I Ching Payment Operations Runbook

Status: current Commercial V2 payment operations contract (runtime synchronized 2026-12-12, post #152). This document describes the deployment-gated one-time credit-pack system only. It does not introduce subscriptions.

## Product truth

Quick I Ching sells one-time reading-credit packs:

- `one`: 1 credit, local catalog USD 2.99
- `three`: 3 credits, local catalog USD 6.99
- `five`: 5 credits, local catalog USD 9.99

The browser is never authoritative for product ID, amount, currency, payment status, entitlement grant, refund eligibility, or refund status. Before enabling a Waffo deployment, authenticated provider reads must confirm the configured provider product IDs and their amount/currency mapping for all three packs.

## Environment contract

`APP_ENV` is the deployment-stage authority at the provider boundary:

- `development`, `test`, `staging` require `WAFFO_ENVIRONMENT=test`
- `production` requires `WAFFO_ENVIRONMENT=prod`

When `NODE_ENV=production`, `APP_ENV` must be explicit. A mismatched Waffo environment fails closed. Test and production credentials/product mappings must remain isolated.

Required Waffo configuration is server-only: merchant ID, private key, store ID, selected-environment product IDs, and checkout URL encryption keys. Never place them in `NEXT_PUBLIC_*` values.

## Checkout and payment authority

Checkout uses a stable client transaction request ID stored per pack in `sessionStorage`. Retry, refresh, network timeout, rate limit and retryable HTTP 409 retain that request ID. An explicit non-retryable terminal/expired checkout conflict retires the stale request identity so a new click can start a new purchase. It is also cleared after authoritative checkout handoff or before authentication where no checkout could have been created. Return context is stored in sessionStorage and localStorage when available. The return page checks the matching order for the authenticated account via `/api/user/me?orderId=…`; only `paid` confirms receipt, never a balance increase alone. Temporary lookup/auth unavailability preserves recovery context and order ID for retry. Cross-device/isolated WebView recovery is not guaranteed.

The server owns product key -> quantity/amount/currency/provider-product mapping. Waffo checkout receives the internal payment order ID as the merchant order reference.

The return page never grants credits. Payment success comes only from:

1. a verified signed Waffo event; or
2. authenticated Waffo provider read used by missed-webhook recovery.

Both paths must strictly match environment, store, merchant order reference, buyer identity where supplied/required, provider order/payment identity, configured provider product ID, amount, currency, and one-time order relation.

## Webhook identity and replay

The signed Waffo payload `eventId` is the business-event dedupe identity. Delivery `id` is retained separately for delivery diagnostics.

Unsupported verified events are recorded as ignored, without launching an outbox workflow. Business uniqueness is `(provider, provider_environment, event_id)`. A duplicate event with the same canonical payload is a no-op. Reuse of the same business `eventId` with conflicting payload/type is fail-closed into a durable conflict and financial review.

Webhook verification uses the raw request body and the configured Waffo environment. Invalid signature, stale/future timestamp outside the locked SDK contract, wrong environment, wrong store, identity mismatch, or replay conflict never grants or revokes credits.

## Entitlement lifecycle

A successful paid order grants exactly the pack quantity once. Grant idempotency is protected by order identity, one entitlement batch per order, and the grant ledger business key.

A reading task follows:

`reserve -> generation -> success commit`

or

`reserve -> generation -> failure/timeout release`

Creating a task does not permanently consume a credit. Only a successfully finalized deep reading consumes one. Failed/timed-out work releases the reservation. Retry of the same task is idempotent and cannot double-consume.

## Missed-payment recovery

Reconcile runs authenticated Waffo payment reads before stale checkout cleanup. A provider-read success can settle the local one-time order and grant its entitlement without fabricating a webhook inbox row or event ID. `not_found`, pending, timeout, ambiguous, multiple, or contract-mismatched provider results do not grant credits. Recoverable not_found/pending/timeout candidates rotate by updated_at; transient read failures remain recoverable, and ambiguous/contract errors are routed to financial review. Checkout cleanup does not reset queue rotation. Only an authenticated, matched provider terminal failed/canceled payment may be classified confirmed unpaid. No automatic not_found cutoff (including 24 hours) is approved; later legitimate payment must remain recoverable. Long-term archive policy requires Owner approval.

The scheduled sweep runs daily at UTC 00:00. The default 10-second service budget reserves time for local cleanup; when payment and refund recovery are both present, their remote budget is divided and deadlines/abort signals bound provider reads. This provides progress opportunity, not a guaranteed wall-clock or settlement SLA under all workloads. Durable outbox processing and per-reading GET timeout recovery remain separate mechanisms.

## Refund policy

User policy:

1. user applies within 7 days of paid time;
2. automatic screening records eligibility and credit-availability state;
3. a human operator makes the final approve/reject decision;
4. only an approved, still-safe intent may cross the provider-write fence;
5. target operational handling is within 3 business days.

A browser refund request only creates/returns a local `refund_intent`. It never calls Waffo refund creation.

A request with partially consumed, reserved, or otherwise unavailable source credits is `manual_exception`. Quick I Ching does not invent prorated refunds or deduct unrelated credits. Operator approval of a manual exception is blocked until an explicit policy decision exists outside this runbook. If a temporary reservation is later released, the existing intent is not automatically rescreened and a repeat application returns the existing intent; no automatic retry is currently implemented. This customer-recovery policy is explicitly deferred, not a claim of implemented retry.

## Provider refund write fence

Internal refund operator endpoints use two independent server-only credential maps defined by `src/server/refunds/operator-auth.ts`:

- `REFUND_DECISION_OPERATOR_CREDENTIALS` authorizes approve/reject decisions at `POST /api/internal/refunds/{refundId}/decision`. It does not authorize provider dispatch.
- `REFUND_DISPATCH_OPERATOR_CREDENTIALS` authorizes dispatch at `POST /api/internal/refunds/{refundId}/dispatch`. It cannot approve/reject an intent or bypass the approved-intent, source-credit, or one-shot dispatch checks below.

Each variable is a JSON object mapping stable operator IDs to Bearer secrets. Operator IDs must match `[A-Za-z0-9][A-Za-z0-9._@:+-]{0,127}` without surrounding whitespace; secrets must contain 16–256 printable, non-whitespace ASCII characters. Both maps must be valid and non-empty for complete configuration readiness. Malformed JSON, invalid entries, or any repeated secret within or across the maps invalidates both authorities; a missing/empty map disables its role. Operator IDs may appear in both maps, but each role must have a distinct secret. Authentication derives the operator identity from the matching server-side map, not a caller-supplied operator ID; decisions and fenced dispatches retain that identity in their records and audit events.

Keep credentials isolated between roles and environments, under Owner-managed secret storage. They must not reuse `CRON_SECRET` or Waffo Merchant credentials and must never appear in browser code, `NEXT_PUBLIC_*`, URLs, logs, documentation, or PR evidence. There is no fallback to the legacy shared refund secret or to cron authentication. A refund role credential authorizes only its internal operation, not Waffo Merchant authentication, reconciliation, configuration changes, deployment, or a new real payment/refund validation run.

When sensitive environment values cannot be read back in plaintext, distinguish presence from validity. The existing environment audit checks the target project's Vercel `production`-target metadata (also used by the separate Staging project's Production deployment), exact `APP_ENV` / `WAFFO_ENVIRONMENT` mapping, and both credential maps with the runtime parser. Hidden credential values remain `unreadableRequiredValues`; metadata presence alone cannot make the audit pass. Do not fabricate readable values, relabel that audit as successful, or weaken the gate.

The already-passed **2026-12-06 P0 configuration closeout** retained the original audit's `ok=false`, `missingKeys=[]`, and both role keys in `unreadableRequiredValues`. Its separate configuration/authentication PASS was supported by validation with the original runtime parser before provisioning, cross-process readback from Owner-managed persistent secret storage, sensitive Production-scoped metadata, and post-deployment authentication evidence: missing, incorrect, and cross-role credentials returned 401; each correct role credential with a non-UUID refund ID returned 400 `INVALID_REQUEST`, before any refund database or provider operation. Reuse the redacted Owner archive `2026-12-06-p0-refund-closeout` (`验收报告.md` and `evidence.json`) with its recorded project, environment, source SHA, and deployment binding; do not expose secrets or repeat live requests solely to compensate for unreadable values. If that evidence cannot establish the configuration being reviewed, leave verification inconclusive pending Owner-authorized review. This historical P0 PASS covers configuration/authentication only, not the ongoing P1 final refund-terminal acceptance; no P1 PASS is asserted here.

Approval and provider dispatch are intentionally separate operations. Immediately before dispatch, the repository re-locks the payment order, refund intent, and source entitlement batch and re-checks that the original credits remain fully available.

Before the Waffo refund request, local state is durably changed from:

`not_started / attempt=0`

to:

`dispatched / attempt=1`

Only the worker that wins this fence may call the provider. Concurrent workers and every later retry are read-only unless the adapter can prove that the Waffo refund endpoint itself was never dispatched.

The stable local refund intent UUID is sent as `refundTicketMerchantExternalId` and in Quick I Ching refund metadata. A confirmed provider response stores Waffo's refund-ticket ID but is not treated as final settlement unless provider state is final.

Waffo refund creation requires Merchant API Key authentication, not the SDK customer-session `createRefundTicket` path. Quick uses the pinned Pancake TS `0.19.1` merchant transport for the signed REST request, without a gateway `X-Idempotency-Key`. The API Key determines test/prod scope; an `X-Environment` header cannot switch a merchant key's environment. Quick retains its durable one-shot fence and classifies write outcomes conservatively:

- **A — definitely not dispatched:** authoritative payment/merchant-client preflight fails before the refund endpoint, or local request validation fails before network dispatch. A remote error labelled `sdk` is not proof of local validation. The local fence may be reset to `not_started / attempt=0`, permitting a later explicitly safe retry.
- **B — definite provider rejection:** a structured non-retryable provider 4xx response proves rejection. The intent becomes terminal `failed`; the original provider-write attempt remains recorded and no automatic second POST is allowed.
- **C — possibly dispatched / unknown:** network errors, non-JSON responses, 5xx, timeout-like/conflict/rate-limit responses, or any contract/persistence failure after the refund endpoint may have accepted the request. The intent becomes `ambiguous / reconciliation_required`; every later worker is provider-read only.

If the provider call times out, resets, loses its response, or local persistence fails after the provider may have accepted the request, the intent therefore remains in class C. There is no automatic second refund POST.

## Refund reconciliation and settlement

Ambiguous/dispatched/confirmed intents are reconciled by authenticated provider READ under a claim/lease. Provider network I/O occurs outside the database transaction. Applying a result requires the current lease token; a stale worker cannot settle after losing the lease.

Provider-read correlation must prove the local refund intent, payment/order identity, environment/store, full amount/currency, provider ticket/refund identity, and merchant correlation. Zero, multiple, mismatched, or contradictory records fail closed.

Webhook settlement and provider-read settlement call the same refund settlement core. A provider-initiated refund without an existing intent is validated against buyer/order/environment/store/product/amount/currency/tax facts before intent creation; an out-of-order refund for a not-yet-paid checkout is deferred, and unmatched refund.failed does not fabricate an approved intent. Invalid or conflicting associations remain fail-closed. Missing webhook provider references do not erase an existing ticket/refund reference. Replay order is safe in all directions:

- webhook first -> later provider read is no-op/reference enrichment only;
- provider read first -> late webhook is no-op;
- repeated provider reads are no-op;
- concurrent webhook/provider-read may have one winner, but only one revoke ledger entry is allowed.

A successful full refund revokes only the still-available source entitlement batch and marks the order refunded. If the source credits changed after dispatch, the system enters financial review instead of revoking unrelated balance or creating a negative balance.

Reconciliation attempts are capped. Exhaustion moves the order to financial review while leaving the provider write attempt count at exactly one for any actually/possibly dispatched refund request.

## Legacy refund safety

Do not infer new refund-intent correlation from legacy external references. Do not manually bind an unproven provider ticket, fabricate a webhook, or mark success by hand. If authenticated provider reads cannot prove a unique correlation, leave the record fail-closed for manual financial review.

### Already-applied signed refund convergence

The durable outbox consumer uses `CloseoutPaymentRepository`, the same refund settlement authority as reconciliation. A legacy order that is already `refunded` is not, by itself, evidence that its refund intent succeeded.

The existing leased, authenticated provider-READ reconciliation may converge an approved `processing` / `reconciliation_required` intent only when its original confirmed one-shot dispatch, provider ticket/refund, store/environment, payment/order/product, full amount/currency, immutable signed payment/refund inboxes, and exact source grant/revoke ledger all agree. The signed refund business `eventId` must be the proven provider refund ID and its merchant refund correlation must be the same intent UUID. Missing, ambiguous, conflicting, unrelated-review, or partially applied evidence stays fail-closed.

This convergence does not insert or update grant/revoke ledger entries, change source quantities, rewrite the refunded order, reset dispatch/reconciliation attempts, replay callbacks, or call refund creation. It clears only the validated source batch's residual refund lock and appends `refund_terminal_recovered` with the existing ledger/inbox IDs, payload hashes, provider references, previous state/error, and zero new revocation. Existing audit and inbox/outbox evidence remains intact. Only an open review for that same order/refund inbox and `REFUND_ORDER_ALREADY_REFUNDED_WITHOUT_INTENT_SETTLEMENT` may become `resolved` with a resolution timestamp; unrelated reviews/conflicts block convergence. No review row is fabricated when none exists. Reconciliation reports a rejected settlement as manual review, not as successfully settled.

## Waffo Test guardrail

For production-readiness validation, use at most one new clean Waffo Test payment/refund sample for the real refund E2E. If the first approved Test refund dispatch produces an ambiguous outcome and authenticated provider reads show zero refund tickets/refunds, stop. Keep the local intent `reconciliation_required`, verify that only one refund POST occurred, and do not create additional payments/refund samples to work around the provider Test behavior.

## Release validation

Before Commercial V2 payment activation:

- run migration integrity, lint, typecheck, unit, production build, Drizzle check, and serial PostgreSQL integration;
- run browser validation for login, pricing, checkout handoff/return, account purchase display, refund application, and operator flow;
- authenticate-read all 1/3/5 Waffo product mappings;
- execute one clean Waffo Test checkout only after explicit operator/user confirmation at the final Waffo pay action;
- prove successful generation consumes one credit and controlled failure releases one reservation;
- execute the refund path application -> auto-screen -> manual approval, then obtain explicit confirmation immediately before the operation that would issue the Waffo Test refund;
- keep production financial actions read-only unless separately authorized;
- inspect the release-candidate head and resolve applicable high-priority review findings before production activation.
