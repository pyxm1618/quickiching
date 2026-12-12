import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  loadAccountModal: vi.fn(),
  sql: vi.fn(),
  loadEntitlementBalance: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: mocks.getCurrentUser,
}));

vi.mock("@/server/account/modal-loader", () => ({ loadAccountModal: mocks.loadAccountModal }));
vi.mock("@/server/db/client", () => ({ getPostgresClient: () => mocks.sql }));
vi.mock("@/server/loaders", () => ({ loadEntitlementBalance: mocks.loadEntitlementBalance }));

describe("GET /api/user/me", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns user id and email when authenticated", async () => {
    mocks.getCurrentUser.mockResolvedValue({ id: "user-123", email: "user@example.com" });
    const response = await GET(new Request("https://www.quickiching.com/api/user/me"));
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data).toEqual({
      user: { id: "user-123", email: "user@example.com" },
    });
    expect(mocks.loadAccountModal).not.toHaveBeenCalled();
  });

  it("returns user null when unauthenticated", async () => {
    mocks.getCurrentUser.mockResolvedValue(null);
    const response = await GET(new Request("https://www.quickiching.com/api/user/me"));
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data).toEqual({ user: null });
  });

  it("returns user null gracefully when getCurrentUser throws", async () => {
    mocks.getCurrentUser.mockRejectedValue(new Error("AUTH_DISABLED"));
    const response = await GET(new Request("https://www.quickiching.com/api/user/me"));
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data).toEqual({ user: null });
  });
});

describe("on-demand Account view", () => {
  it("requires a session for private Account data", async () => {
    mocks.getCurrentUser.mockResolvedValue(null);
    const response = await GET(new Request("https://www.quickiching.com/api/user/me?view=account"));
    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
  it("fails explicitly if session infrastructure fails", async () => {
    mocks.getCurrentUser.mockRejectedValue(new Error("AUTH_UNAVAILABLE"));
    const response = await GET(new Request("https://www.quickiching.com/api/user/me?view=account"));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "ACCOUNT_UNAVAILABLE" });
  });
});

it("scopes on-demand Account data to session identity, ignoring caller-supplied user IDs", async () => {
  mocks.getCurrentUser.mockResolvedValue({ id: "owner", email: "owner@example.com" });
  mocks.loadAccountModal.mockResolvedValue({ email: "owner@example.com", purchases: [], signInMethods: ["Google"], balance: { available: 2, expiringSoon: 0 } });
  const response = await GET(new Request("https://www.quickiching.com/api/user/me?view=account&userId=other"));
  expect(response.status).toBe(200);
  expect(mocks.loadAccountModal).toHaveBeenCalledWith({ id: "owner", email: "owner@example.com" });
  expect((await response.json()).email).toBe("owner@example.com");
  expect(response.headers.get("Cache-Control")).toBe("no-store");
});

describe("orderStatus lookup via orderId query param", () => {
  const validOrderId = "550e8400-e29b-41d4-a716-446655440000";

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("DATABASE_ADAPTER_MODE", "postgres");
    vi.stubEnv("DATABASE_URL", "postgresql://fixture@localhost/db");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns the owned order status and available credits for a valid UUID", async () => {
    mocks.getCurrentUser.mockResolvedValue({ id: "owner", email: "owner@example.com" });
    mocks.sql.mockResolvedValue([{ status: "paid" }]);
    mocks.loadEntitlementBalance.mockResolvedValue({ available: 3, expiringSoon: 0 });

    const response = await GET(new Request(`https://www.quickiching.com/api/user/me?orderId=${validOrderId}`));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      user: { id: "owner", email: "owner@example.com" },
      orderStatus: "paid",
      availableCredits: 3,
    });
    const [parts, ...values] = mocks.sql.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    expect(parts.join("?")).toContain("payment_orders");
    expect(values).toEqual([validOrderId, "owner"]);
  });

  it("returns orderStatus null when order is not owned or missing", async () => {
    mocks.getCurrentUser.mockResolvedValue({ id: "owner", email: "owner@example.com" });
    mocks.sql.mockResolvedValue([]);
    mocks.loadEntitlementBalance.mockResolvedValue({ available: 0, expiringSoon: 0 });

    const response = await GET(new Request(`https://www.quickiching.com/api/user/me?orderId=${validOrderId}`));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      user: { id: "owner", email: "owner@example.com" },
      orderStatus: null,
      availableCredits: 0,
    });
  });

  it("rejects non-UUID orderId without querying PostgreSQL", async () => {
    mocks.getCurrentUser.mockResolvedValue({ id: "owner", email: "owner@example.com" });

    const response = await GET(new Request("https://www.quickiching.com/api/user/me?orderId=not-a-uuid"));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      user: { id: "owner", email: "owner@example.com" },
      orderStatus: null,
    });
    expect(mocks.sql).not.toHaveBeenCalled();
  });

  it("returns orderStatus null when unauthenticated without querying PostgreSQL", async () => {
    mocks.getCurrentUser.mockResolvedValue(null);

    const response = await GET(new Request(`https://www.quickiching.com/api/user/me?orderId=${validOrderId}`));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      user: null,
      orderStatus: null,
    });
    expect(mocks.sql).not.toHaveBeenCalled();
  });

  it("returns 503 ORDER_LOOKUP_UNAVAILABLE instead of orderStatus null when authoritative lookup fails", async () => {
    mocks.getCurrentUser.mockResolvedValue({ id: "owner", email: "owner@example.com" });
    mocks.sql.mockRejectedValue(new Error("DB_CONNECTION_LOST"));

    const response = await GET(new Request(`https://www.quickiching.com/api/user/me?orderId=${validOrderId}`));
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ error: "ORDER_LOOKUP_UNAVAILABLE" });
  });
});
