import { describe, expect, it } from "vitest";
import { createPostgresAccountRepository } from "./postgres-repository";

describe("createPostgresAccountRepository.deleteAccount PII erasure", () => {
  it("erases verifications and login_intents and redacts refund_intents.reason while preserving financial tables", async () => {
    const executed: Array<{ sql: string; values: unknown[] }> = [];
    const runner = async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const normalized = strings.join(" ").replace(/\s+/g, " ").trim().toLowerCase();
      executed.push({ sql: normalized, values });
      if (normalized.startsWith("select id, email from users")) {
        return [{ id: "user-1", email: "Alice@Example.com" }];
      }
      if (normalized.startsWith("select id, batch_id from entitlement_reservations")) {
        return [];
      }
      return [];
    };

    const sql = Object.assign(runner, {
      begin: async (callback: (tx: typeof runner) => Promise<unknown>) => callback(runner),
    }) as any;

    const repo = createPostgresAccountRepository({ sql });
    await expect(repo.deleteAccount("user-1")).resolves.toEqual({ success: true });

    const verificationsDelete = executed.find((entry) => entry.sql.startsWith("delete from verifications"));
    expect(verificationsDelete).toBeDefined();
    expect(verificationsDelete?.values).toContain("alice@example.com");
    expect(verificationsDelete?.values).toContain("\"alice@example.com\"");

    const loginIntentsDelete = executed.find((entry) => entry.sql.startsWith("delete from login_intents"));
    expect(loginIntentsDelete).toBeDefined();
    expect(loginIntentsDelete?.values).toEqual(["user-1"]);

    const refundRedact = executed.find((entry) => entry.sql.startsWith("update refund_intents"));
    expect(refundRedact).toBeDefined();
    expect(refundRedact?.sql).toContain("reason = 'redacted after account deletion'");
    expect(refundRedact?.values).toEqual(["user-1"]);

    expect(executed.some((entry) => entry.sql.includes("delete from payment_orders"))).toBe(false);
    expect(executed.some((entry) => entry.sql.includes("delete from entitlement_"))).toBe(false);
    expect(executed.some((entry) => entry.sql.includes("delete from refund_intents"))).toBe(false);
  });
});
