import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { applyAuthoritativePaymentSettlement } from "./payment-provider-read-settlement";
import { createPaymentRecoveryService } from "./payment-recovery-service";
import { PostgresPaymentRecoveryRepository } from "./postgres-payment-recovery";
import { createReconcileService } from "@/server/reconcile/reconcile-service";

const databaseURL = process.env.TEST_DATABASE_URL;
if (!databaseURL) throw new Error("TEST_DATABASE_URL is required for PostgreSQL integration tests");
const sql = postgres(databaseURL, { max: 8, prepare: false });
const db = drizzle(sql);

async function checkoutFixture() {
  const suffix = randomUUID();
  const userId = `payment-recovery-user-${suffix}`;
  const orderId = randomUUID();
  await sql`
    insert into users (id, name, email, email_verified, created_at, updated_at)
    values (${userId}, 'Payment Recovery User', ${`${suffix}@payment-recovery.example.com`}, true, now(), now())
  `;
  await sql`
    insert into payment_orders (
      id, user_id, product_key, quantity, amount_minor, currency, request_id,
      provider, provider_environment, provider_product_id,
      provider_checkout_session_id, provider_checkout_url, checkout_expires_at,
      status, created_at, updated_at
    ) values (
      ${orderId}, ${userId}, 'three', 3, 699, 'USD', ${`payment-recovery-${suffix}`},
      'waffo', 'test', 'PROD_test_three',
      ${`CHK_${suffix}`}, ${`enc:v1:test-fixture-${suffix}`}, now() - interval '1 minute',
      'checkout_created', now() - interval '10 minutes', now() - interval '10 minutes'
    )
  `;
  return { userId, orderId };
}

function payment(orderId: string) {
  return {
    environment: "test" as const,
    storeId: "STO_test",
    model: "one_time" as const,
    merchantOrderReference: orderId,
    providerOrderId: `ORD_${orderId}`,
    providerPaymentId: `PAY_${orderId}`,
    providerProductId: "PROD_test_three",
    status: "succeeded" as const,
    amountMinor: 699,
    currency: "USD" as const,
  };
}

describe("authoritative one-time payment provider-read settlement", () => {
  beforeAll(async () => {
    await migrate(db, { migrationsFolder: "drizzle" });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it("grants source-bound credits exactly once without fabricating a webhook record", async () => {
    const fixture = await checkoutFixture();
    const input = { orderId: fixture.orderId, payment: payment(fixture.orderId), source: "provider_read_reconciliation" as const, now: new Date() };

    await expect(applyAuthoritativePaymentSettlement(sql, input)).resolves.toMatchObject({ outcome: "succeeded" });
    await expect(applyAuthoritativePaymentSettlement(sql, input)).resolves.toMatchObject({ outcome: "already_settled" });

    const rows = await sql<Array<{
      order_status: string;
      provider_order_id: string | null;
      provider_payment_id: string | null;
      available: number;
      grant_count: number;
      webhook_count: number;
    }>>`
      select o.status as order_status, o.provider_order_id, o.provider_payment_id,
        b.quantity_available::int as available,
        (select count(*)::int from entitlement_ledger l where l.order_id = o.id and l.action = 'grant') as grant_count,
        (select count(*)::int from payment_webhook_inbox i where i.linked_order_id = o.id) as webhook_count
      from payment_orders o join entitlement_batches b on b.order_id = o.id
      where o.id = ${fixture.orderId}
    `;
    expect(rows[0]).toEqual({
      order_status: "paid",
      provider_order_id: payment(fixture.orderId).providerOrderId,
      provider_payment_id: payment(fixture.orderId).providerPaymentId,
      available: 3,
      grant_count: 1,
      webhook_count: 0,
    });
  });

  it("fails closed on provider product mismatch and grants nothing", async () => {
    const fixture = await checkoutFixture();
    const mismatched = { ...payment(fixture.orderId), providerProductId: "PROD_wrong" };
    await expect(applyAuthoritativePaymentSettlement(sql, {
      orderId: fixture.orderId,
      payment: mismatched,
      source: "provider_read_reconciliation",
      now: new Date(),
    })).resolves.toMatchObject({ outcome: "financial_review" });

    const rows = await sql<Array<{ status: string; batches: number }>>`
      select o.status, (select count(*)::int from entitlement_batches b where b.order_id = o.id) as batches
      from payment_orders o where o.id = ${fixture.orderId}
    `;
    expect(rows[0]).toEqual({ status: "financial_review", batches: 0 });
  });

  it("rotates timed-out and not_found candidates across PostgreSQL sweeps without starving later orders or refund reconciliation (P1-A2-01, G-01)", async () => {
    const repo = new PostgresPaymentRecoveryRepository(sql);

    // Seed 2 orders in an isolated 2020 timestamp window (strictly older than any rows left
    // by earlier serial PostgreSQL test files) so orderA sits strictly ahead of orderB:
    // - orderA: times out on sweep 1 (exhausting payment slice), returns not_found on sweep 2,
    //           then finally settles on sweep 3 (delayed legal settlement after checkout_expires_at cleared).
    // - orderB: legitimate succeeded payment waiting behind orderA.
    const orderA = await checkoutFixture();
    const orderB = await checkoutFixture();
    await sql`
      update payment_orders
      set created_at = '2020-01-01T00:00:00.000Z',
          checkout_expires_at = '2020-01-01T00:05:00.000Z',
          updated_at = '2020-01-01T00:00:00.000Z'
      where id = ${orderA.orderId}
    `;
    await sql`
      update payment_orders
      set created_at = '2020-01-01T00:01:00.000Z',
          checkout_expires_at = '2020-01-01T00:06:00.000Z',
          updated_at = '2020-01-01T00:01:00.000Z'
      where id = ${orderB.orderId}
    `;

    let orderACalls = 0;
    let fakeNowMs = Date.UTC(2020, 0, 1, 0, 10, 0);
    const provider = {
      getPayment: vi.fn(async (input: { merchantOrderReference: string; signal?: AbortSignal }) => {
        if (input.merchantOrderReference === orderA.orderId) {
          orderACalls += 1;
          if (orderACalls === 1) {
            // Simulate provider read hanging past payment recovery deadline slice
            fakeNowMs += 5_000;
            throw new Error("AbortError: payment lookup timed out at deadline");
          }
          if (orderACalls === 2) {
            return { status: "not_found" as const };
          }
          return { status: "found" as const, payment: payment(orderA.orderId) };
        }
        if (input.merchantOrderReference === orderB.orderId) {
          return { status: "found" as const, payment: payment(orderB.orderId) };
        }
        return { status: "not_found" as const };
      }),
    };

    const paymentRecovery = createPaymentRecoveryService({
      repository: repo,
      provider,
      settle: (input) => applyAuthoritativePaymentSettlement(sql, input),
      storeId: "STO_test",
      now: () => new Date(fakeNowMs),
    });

    const refundReconciliation = {
      run: vi.fn().mockResolvedValue({ claimed: 1 }),
    };
    const outboxDispatcher = {
      dispatchAllPending: vi.fn().mockResolvedValue({ processedCount: 0, results: [] }),
    };
    const reconcile = createReconcileService({
      sql,
      outboxDispatcher: outboxDispatcher as any,
      paymentRecovery,
      refundReconciliation,
    });

    // Sweep 1: orderA times out and consumes the payment slice, gets rotated to tail (NOT closed).
    // Refund reconciliation MUST still run in the same sweep because payment slice is bounded to 50% of remote budget.
    const dateNowSpy = vi.spyOn(Date, "now").mockImplementation(() => fakeNowMs);
    try {
      const sweep1 = await reconcile.runReconcile({ budgetMs: 10_000 });
      expect(sweep1.paymentsRecovered).toBe(0);
      expect(sweep1.refundsReconciled).toBe(1);
      expect(refundReconciliation.run).toHaveBeenCalledTimes(1);

      // Step 4 cleaned expired checkout_created orders to financial_review with checkout_expires_at = null.
      const afterSweep1A = await sql<Array<{ status: string; checkout_error_code: string | null; checkout_expires_at: Date | null }>>`
        select status, checkout_error_code, checkout_expires_at from payment_orders where id = ${orderA.orderId}
      `;
      expect(afterSweep1A[0]?.status).toBe("financial_review");
      expect(afterSweep1A[0]?.checkout_error_code).toBe("CHECKOUT_EXPIRED");
      expect(afterSweep1A[0]?.checkout_expires_at).toBeNull();

      // Sweep 2 (25 hours later): orderB is now ahead of rotated orderA and settles cleanly;
      // orderA returns not_found (>24h after created_at, with checkout_expires_at=null) and is rotated, NOT permanently closed.
      fakeNowMs += 25 * 60 * 60 * 1000;
      const sweep2 = await reconcile.runReconcile({ budgetMs: 10_000 });
      expect(sweep2.paymentsRecovered).toBe(1);
      expect(refundReconciliation.run).toHaveBeenCalledTimes(2);

      const orderBState = await sql<Array<{ status: string; available: number; grants: number }>>`
        select o.status, b.quantity_available::int as available,
          (select count(*)::int from entitlement_ledger l where l.order_id = o.id and l.action = 'grant') as grants
        from payment_orders o join entitlement_batches b on b.order_id = o.id
        where o.id = ${orderB.orderId}
      `;
      expect(orderBState[0]).toEqual({ status: "paid", available: 3, grants: 1 });

      // orderA was NOT permanently closed by not_found even >24h later.
      const orderAAfterNotFound = await sql<Array<{ status: string; checkout_error_code: string | null }>>`
        select status, checkout_error_code from payment_orders where id = ${orderA.orderId}
      `;
      expect(orderAAfterNotFound[0]).toEqual({ status: "financial_review", checkout_error_code: "CHECKOUT_EXPIRED" });

      // Sweep 3: delayed legal payment for orderA finally arrives and settles exactly once.
      fakeNowMs += 60 * 60 * 1000;
      const sweep3 = await reconcile.runReconcile({ budgetMs: 10_000 });
      expect(sweep3.paymentsRecovered).toBe(1);

      // Sweep 4: idempotency check — neither order grants credits again.
      fakeNowMs += 60 * 60 * 1000;
      const sweep4 = await reconcile.runReconcile({ budgetMs: 10_000 });
      expect(sweep4.paymentsRecovered).toBe(0);

      for (const orderId of [orderA.orderId, orderB.orderId]) {
        const finalRows = await sql<Array<{ status: string; batches: number; available: number; grants: number }>>`
          select o.status,
            (select count(*)::int from entitlement_batches b where b.order_id = o.id) as batches,
            (select coalesce(sum(b.quantity_available), 0)::int from entitlement_batches b where b.order_id = o.id) as available,
            (select count(*)::int from entitlement_ledger l where l.order_id = o.id and l.action = 'grant') as grants
          from payment_orders o where o.id = ${orderId}
        `;
        expect(finalRows[0]).toEqual({ status: "paid", batches: 1, available: 3, grants: 1 });
      }
    } finally {
      dateNowSpy.mockRestore();
    }
  });
});
