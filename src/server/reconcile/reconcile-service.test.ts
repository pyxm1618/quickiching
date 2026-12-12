import { afterEach, describe, expect, it, vi } from "vitest";
import { createReconcileService } from "./reconcile-service";

describe("ReconcileService deadline propagation", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("passes one absolute deadline into outbox dispatch", async () => {
    const dispatchAllPending = vi.fn().mockResolvedValue({ processedCount: 0, results: [] });
    const sql = Object.assign(
      async () => [],
      { begin: async (callback: (transaction: any) => Promise<unknown>) => callback(sql as any) },
    ) as any;

    const clock = vi.spyOn(Date, "now");
    clock
      .mockReturnValueOnce(1_000)
      .mockReturnValueOnce(1_000)
      .mockReturnValue(11_000);

    const service = createReconcileService({
      sql,
      outboxDispatcher: { dispatchAllPending } as any,
    });

    await service.runReconcile({ budgetMs: 10_000 });

    expect(dispatchAllPending).toHaveBeenCalledWith({
      batchSize: 20,
      maxBatches: 3,
      deadlineAt: 11_000,
    });
  });

  it("bounds external provider queries with a reserved remote deadline so local cleanup still runs", async () => {
    const dispatchAllPending = vi.fn().mockResolvedValue({ processedCount: 0, results: [] });
    const queries: string[] = [];
    const sql = Object.assign(
      async (strings: TemplateStringsArray) => {
        queries.push(strings.join(" "));
        return [];
      },
      { begin: async (callback: (transaction: any) => Promise<unknown>) => callback(sql as any) },
    ) as any;

    let nowMs = 1_000;
    vi.spyOn(Date, "now").mockImplementation(() => nowMs);

    const paymentRecovery = {
      run: vi.fn().mockImplementation(async () => {
        // Consume the entire 4s payment slice (1_000 -> 5_000), leaving 4s for refund reconciliation and 2s for local cleanup.
        nowMs = 5_000;
        return { settled: 1 };
      }),
    };
    const refundReconciliation = {
      run: vi.fn().mockImplementation(async () => {
        nowMs = 9_000;
        return { claimed: 1 };
      }),
    };

    const service = createReconcileService({
      sql,
      outboxDispatcher: { dispatchAllPending } as any,
      paymentRecovery,
      refundReconciliation,
    });

    const metrics = await service.runReconcile({ budgetMs: 10_000 });

    expect(paymentRecovery.run).toHaveBeenCalledWith({ limit: 5, deadlineAt: 5_000 });
    expect(refundReconciliation.run).toHaveBeenCalledWith({ limit: 5, deadlineAt: 9_000 });
    expect(metrics.paymentsRecovered).toBe(1);
    expect(metrics.refundsReconciled).toBe(1);
    expect(queries.some((q) => q.includes("update payment_orders"))).toBe(true);
    expect(queries.some((q) => q.includes("update generation_jobs"))).toBe(true);
    expect(queries.some((q) => q.includes("from entitlement_reservations"))).toBe(true);
    expect(queries.some((q) => q.includes("update workflow_runs"))).toBe(true);
  });

  it("passes the real remote deadlineAt into refundReconciliation when remote budget remains", async () => {
    const dispatchAllPending = vi.fn().mockResolvedValue({ processedCount: 0, results: [] });
    const sql = Object.assign(
      async () => [],
      { begin: async (callback: (transaction: any) => Promise<unknown>) => callback(sql as any) },
    ) as any;

    let nowMs = 1_000;
    vi.spyOn(Date, "now").mockImplementation(() => nowMs);

    const paymentRecovery = {
      run: vi.fn().mockImplementation(async () => {
        nowMs = 3_000;
        return { settled: 0 };
      }),
    };
    const refundReconciliation = {
      run: vi.fn().mockResolvedValue({ claimed: 2 }),
    };

    const service = createReconcileService({
      sql,
      outboxDispatcher: { dispatchAllPending } as any,
      paymentRecovery,
      refundReconciliation,
    });

    const metrics = await service.runReconcile({ budgetMs: 10_000 });
    expect(paymentRecovery.run).toHaveBeenCalledWith({ limit: 5, deadlineAt: 5_000 });
    expect(refundReconciliation.run).toHaveBeenCalledWith({ limit: 5, deadlineAt: 9_000 });
    expect(metrics.refundsReconciled).toBe(2);
  });

  it("uses completed status contract, locks generation_jobs before entitlement_reservations, and skips active/completed jobs", async () => {
    const dispatchAllPending = vi.fn().mockResolvedValue({ processedCount: 0, results: [] });
    const executed: string[] = [];
    const sql = Object.assign(
      async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.join(" ").replace(/\s+/g, " ").trim();
        executed.push(text);
        if (text.includes("from entitlement_reservations r")) {
          return [
            {
              res_id: "res-active-job",
              batch_id: "batch-1",
              user_id: "user-1",
              casting_id: "casting-1",
              job_id: "job-active",
            },
            {
              res_id: "res-completed-job",
              batch_id: "batch-c",
              user_id: "user-1",
              casting_id: "casting-c",
              job_id: "job-completed",
            },
            {
              res_id: "res-expired-job",
              batch_id: "batch-2",
              user_id: "user-1",
              casting_id: "casting-2",
              job_id: "job-expired",
            },
          ];
        }
        if (text.includes("from generation_jobs where id =")) {
          if (values[0] === "job-active") {
            return [{ status: "running", lease_active: true }];
          }
          if (values[0] === "job-completed") {
            return [{ status: "completed", lease_active: false }];
          }
          return [{ status: "running", lease_active: false }];
        }
        if (text.includes("from entitlement_reservations where id =")) {
          return [{
            id: String(values[0]),
            batch_id: values[0] === "res-expired-job" ? "batch-2" : "batch-1",
            lease_expired: true,
            orphan_expired: false,
          }];
        }
        return [];
      },
      { begin: async (callback: (transaction: any) => Promise<unknown>) => callback(sql as any) },
    ) as any;

    const service = createReconcileService({
      sql,
      outboxDispatcher: { dispatchAllPending } as any,
    });

    const metrics = await service.runReconcile({ budgetMs: 10_000 });

    expect(metrics.reservationsReleased).toBe(1);
    const selectStrandedSql = executed.find((q) => q.includes("from entitlement_reservations r"));
    expect(selectStrandedSql).toContain("coalesce(j.status::text, '') <> 'completed'");
    expect(selectStrandedSql).not.toContain("'succeeded'");
    const firstJobLockIdx = executed.findIndex((q) => q.includes("from generation_jobs where id =") && q.includes("for update"));
    const firstResLockIdx = executed.findIndex((q) => q.includes("from entitlement_reservations where id =") && q.includes("for update"));
    expect(firstJobLockIdx).toBeGreaterThan(-1);
    expect(firstResLockIdx).toBeGreaterThan(firstJobLockIdx);
    expect(executed.some((q) => q.includes("RESERVATION_LEASE_EXPIRED"))).toBe(true);
  });
});
