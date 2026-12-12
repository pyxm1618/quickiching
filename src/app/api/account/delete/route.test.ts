import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  enabled: true,
  sameOrigin: true,
  userId: "user-1" as string | null,
  sessionError: null as Error | null,
  deleteAccount: vi.fn(),
}));

vi.mock("@/server/auth/capability", () => ({ isAuthCapabilityEnabled: () => mocks.enabled }));
vi.mock("@/server/http/origin-guard", () => ({ isStrictSameOriginRequest: () => mocks.sameOrigin }));
vi.mock("@/lib/auth/session", () => ({
  resolveSession: async () => {
    if (mocks.sessionError) throw mocks.sessionError;
    return mocks.userId ? { user: { id: mocks.userId } } : null;
  },
}));
vi.mock("@/server/db/client", () => ({ getCommercialDatabaseConnection: () => ({ client: {} }) }));
vi.mock("@/server/account/postgres-repository", () => ({
  createPostgresAccountRepository: () => ({ deleteAccount: mocks.deleteAccount }),
}));

import { GET, POST } from "./route";

function request() {
  return new Request("https://www.quickiching.com/api/account/delete", {
    method: "POST",
    headers: {
      origin: "https://www.quickiching.com",
      referer: "https://www.quickiching.com/account",
      "sec-fetch-site": "same-origin",
    },
  });
}

describe("account deletion route", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "postgresql://example.invalid/db");
    mocks.enabled = true;
    mocks.sameOrigin = true;
    mocks.userId = "user-1";
    mocks.sessionError = null;
    mocks.deleteAccount.mockReset().mockResolvedValue({ success: true });
  });

  it("fails closed when auth capability is off", async () => {
    mocks.enabled = false;
    expect((await POST(request())).status).toBe(404);
  });

  it("rejects a CSRF-invalid request before deletion", async () => {
    mocks.sameOrigin = false;
    expect((await POST(request())).status).toBe(403);
    expect(mocks.deleteAccount).not.toHaveBeenCalled();
  });

  it("requires an authenticated user", async () => {
    mocks.userId = null;
    expect((await POST(request())).status).toBe(401);
  });

  it("deletes only the authenticated account and clears session and anonymous cookies", async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(mocks.deleteAccount).toHaveBeenCalledWith("user-1");
    await expect(response.json()).resolves.toEqual({ success: true });

    const setCookies = response.headers.getSetCookie();
    expect(setCookies.some((cookie) => cookie.startsWith("better-auth.session_token=;") && cookie.includes("Max-Age=0"))).toBe(true);
    expect(setCookies.some((cookie) => cookie.startsWith("__Secure-better-auth.session_token=;") && cookie.includes("Max-Age=0") && cookie.includes("Secure"))).toBe(true);
    expect(setCookies.some((cookie) => cookie.startsWith("iching_anon=;") && cookie.includes("Max-Age=0"))).toBe(true);
  });

  it("returns 503 when session resolution fails due to infrastructure outage", async () => {
    mocks.sessionError = new Error("AUTH_INFRASTRUCTURE_UNAVAILABLE");
    const response = await POST(request());
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: "AUTH_UNAVAILABLE" });
    expect(mocks.deleteAccount).not.toHaveBeenCalled();
  });

  it("does not expose GET deletion", async () => {
    const response = await GET();
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
  });
});
