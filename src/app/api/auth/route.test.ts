import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const handlerMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock("@/server/auth/capability", () => ({
  isAuthCapabilityEnabled: () => process.env.TEST_AUTH_CAPABILITY_ENABLED === "true",
}));

vi.mock("@/server/auth/server", () => ({
  getAuthHandler: () => ({
    GET: handlerMocks.get,
    POST: handlerMocks.post,
  }),
}));

import { GET, PATCH, POST } from "./[...all]/route";

const authEnvironment = {
  COMMERCIAL_V2_AUTH_ENABLED: "true",
  COMMERCIAL_V2_CHECKOUT_ENABLED: "false",
  COMMERCIAL_V2_WEBHOOK_INGESTION_ENABLED: "false",
  COMMERCIAL_V2_PAID_DEEP_READING_ENABLED: "false",
  COMMERCIAL_V2_RECONCILE_ENABLED: "false",
  AUTH_ADAPTER_MODE: "better-auth",
  DATABASE_ADAPTER_MODE: "postgres",
  DATABASE_URL: "postgresql://user:password@db.example.com/quickiching",
  BETTER_AUTH_SECRET: "0123456789abcdef0123456789abcdef",
  BETTER_AUTH_URL: "https://www.quickiching.com",
  GOOGLE_CLIENT_ID: "google-client-id",
  GOOGLE_CLIENT_SECRET: "google-client-secret",
  RESEND_API_KEY: "resend-api-key",
  EMAIL_FROM: "Quick I Ching <noreply@example.com>",
  ANONYMOUS_OWNER_KEYS: "v1:anonymous-owner-secret",
};

describe("Auth route capability gate", () => {
  beforeEach(() => {
    handlerMocks.get.mockReset();
    handlerMocks.post.mockReset();
  });

  afterEach(() => vi.unstubAllEnvs());

  it("does not initialize Better Auth or reveal configuration when disabled", async () => {
    const response = await GET(new Request("https://www.quickiching.com/api/auth/get-session"));
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("Not Found");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("explicitly rejects methods outside the Next.js GET/POST surface", async () => {
    vi.stubEnv("TEST_AUTH_CAPABILITY_ENABLED", "true");
    for (const [name, value] of Object.entries(authEnvironment)) vi.stubEnv(name, value);

    const response = await PATCH(new Request("https://www.quickiching.com/api/auth/get-session"));

    expect(response.status).toBe(405);
    expect(await response.text()).toBe("Method Not Allowed");
  });

  it.each([
    ["malformed JSON", "{"],
    ["invalid email", JSON.stringify({ email: "not-an-email", callbackURL: "/signin" })],
  ])("returns 400 for %s instead of an infrastructure 503", async (_label, body) => {
    vi.stubEnv("TEST_AUTH_CAPABILITY_ENABLED", "true");
    for (const [name, value] of Object.entries(authEnvironment)) vi.stubEnv(name, value);

    const response = await POST(new Request("https://www.quickiching.com/api/auth/sign-in/magic-link", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    }));

    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain("0123456789abcdef0123456789abcdef");
  });

  it("rejects oversized JSON POST payloads with 413 (declared and chunked)", async () => {
    vi.stubEnv("TEST_AUTH_CAPABILITY_ENABLED", "true");
    for (const [name, value] of Object.entries(authEnvironment)) vi.stubEnv(name, value);

    const declaredOversized = await POST(new Request("https://www.quickiching.com/api/auth/sign-in/magic-link", {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": String(33 * 1024) },
      body: JSON.stringify({ email: "user@example.com" }),
    }));
    expect(declaredOversized.status).toBe(413);
    expect(declaredOversized.headers.get("cache-control")).toBe("no-store");
    expect(declaredOversized.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(handlerMocks.post).not.toHaveBeenCalled();

    const oversizedBody = JSON.stringify({ email: "user@example.com", padding: "x".repeat(33 * 1024) });
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(oversizedBody));
        controller.close();
      },
    });
    const chunkedOversized = await POST(new Request("https://www.quickiching.com/api/auth/sign-in/magic-link", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: stream,
      duplex: "half",
    } as RequestInit));
    expect(chunkedOversized.status).toBe(413);
    expect(handlerMocks.post).not.toHaveBeenCalled();
  });

  it("strips stale Content-Length, trims BETTER_AUTH_URL, and enforces no-store and noindex headers", async () => {
    vi.stubEnv("TEST_AUTH_CAPABILITY_ENABLED", "true");
    for (const [name, value] of Object.entries(authEnvironment)) vi.stubEnv(name, value);
    vi.stubEnv("BETTER_AUTH_URL", "  https://www.quickiching.com  ");

    let forwardedRequest: Request | null = null;
    handlerMocks.post.mockImplementation(async (req: Request) => {
      forwardedRequest = req;
      const headers = new Headers({
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=300",
      });
      headers.append("Set-Cookie", "better-auth.session_token=tok1; Path=/");
      headers.append("Set-Cookie", "second=val2; Path=/");
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
    });

    const originalBody = JSON.stringify({
      email: "  USER@Example.com  ",
      callbackURL: "https://www.quickiching.com/account",
    });
    const response = await POST(new Request("https://www.quickiching.com/api/auth/sign-in/magic-link", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(Buffer.byteLength(originalBody)),
      },
      body: originalBody,
    }));

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(response.headers.getSetCookie()).toEqual([
      "better-auth.session_token=tok1; Path=/",
      "second=val2; Path=/",
    ]);
    expect(forwardedRequest).not.toBeNull();
    expect(forwardedRequest!.headers.get("content-length")).toBeNull();
    await expect(forwardedRequest!.json()).resolves.toEqual({
      email: "user@example.com",
      callbackURL: "https://www.quickiching.com/account",
    });
  });
});
