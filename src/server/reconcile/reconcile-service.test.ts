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
        // Consume the entire 8s remote slice (1_000 -> 9_000), leaving 2s for steps 4-7.
        nowMs = 9_000;
        return { settled: 1 };
      }),
    };
    const refundReconciliation = {
      run: vi.fn().mockResolvedValue({ claimed: 1 }),
    };

    const service = createReconcileService({
      sql,
      outboxDispatcher: { dispatchAllPending } as any,
      paymentRecovery,
      refundReconciliation,
    });

    const metrics = await service.runReconcile({ budgetMs: 10_000 });

    expect(paymentRecovery.run).toHaveBeenCalledWith({ limit: 5, deadlineAt: 9_000 });
    expect(refundReconciliation.run).not.toHaveBeenCalled();
    expect(metrics.paymentsRecovered).toBe(1);
    expect(queries.some((q) => q.includes("update payment_orders"))).toBe(true);
    expect(queries.some((q) => q.includes("update generation_jobs"))).toBe(true);
    expect(queries.some((q) => q.includes("from entitlement_reservations"))).toBe(true);
    expect(queries.some((q) => q.includes("update workflow_runs"))).toBe(true);
  });

  it("skips releasing reservations whose generation job holds an active lease and fences expired jobs", async () => {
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
              job_status: "running",
            },
            {
              res_id: "res-expired-job",
              batch_id: "batch-2",
              user_id: "user-1",
              casting_id: "casting-2",
              job_id: "job-expired",
              job_status: "running",
            },
          ];
        }
        if (text.includes("select status, lease_expires_at from generation_jobs")) {
          if (values[0] === "job-active") {
            return [{ status: "running", lease_expires_at: new Date(Date.now() + 60_000).toISOString() }];
          }
          return [{ status: "running", lease_expires_at: new Date(Date.now() - 60_000).toISOString() }];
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
    expect(selectStrandedSql).toContain("j.status = 'running'");
    expect(selectStrandedSql).toContain("j.lease_expires_at > clock_timestamp()");
    expect(executed.some((q) => q.includes("RESERVATION_LEASE_EXPIRED"))).toBe(true);
  });
});
