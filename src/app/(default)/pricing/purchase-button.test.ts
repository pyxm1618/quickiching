import { describe, expect, it, vi } from "vitest";
import { CHECKOUT_RETURN_CONTEXT_KEY } from "./checkout-return-context";
import { createCheckoutRequestIdentityStore } from "./checkout-request-identity";
import { completeCheckoutNavigation, handleCheckoutErrorOutcome } from "./purchase-button";

class StorageStub {
  store = new Map<string, string>();
  getItem(key: string) { return this.store.get(key) ?? null; }
  setItem(key: string, value: string) { this.store.set(key, value); }
  removeItem(key: string) { this.store.delete(key); }
}

describe("PurchaseButton checkout response authority", () => {
  const now = Date.parse("2026-11-11T08:00:00.000Z");

  it("persists authoritative expiresAt and navigates only for a complete valid checkout response", () => {
    const storage = new StorageStub();
    const navigate = vi.fn();
    const beforeNavigate = vi.fn();

    const ok = completeCheckoutNavigation({
      body: {
        orderId: "ord-valid",
        checkoutUrl: "https://pancake.waffo.ai/checkout/session#token=abc",
        expiresAt: "2026-11-11T08:20:00.000Z",
      },
      storage: storage as unknown as Storage,
      returnUrl: "/readings/deep?session=cast-123",
      creditsBeforeCheckout: 2,
      nowMs: now,
      beforeNavigate,
      navigate,
    });

    expect(ok).toBe(true);
    expect(beforeNavigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith("https://pancake.waffo.ai/checkout/session#token=abc");
    expect(JSON.parse(storage.getItem(CHECKOUT_RETURN_CONTEXT_KEY)!)).toEqual({
      returnUrl: "/readings/deep?session=cast-123",
      creditsBeforeCheckout: 2,
      orderId: "ord-valid",
      createdAt: now,
      expiresAt: Date.parse("2026-11-11T08:20:00.000Z"),
    });
  });

  it.each([
    ["missing", undefined],
    ["invalid", "not-a-date"],
    ["already expired", "2026-11-11T07:59:59.999Z"],
    ["exactly now", "2026-11-11T08:00:00.000Z"],
  ])("refuses %s expiresAt without context write or checkout navigation", (_label, expiresAt) => {
    const storage = new StorageStub();
    const navigate = vi.fn();
    const beforeNavigate = vi.fn();

    const ok = completeCheckoutNavigation({
      body: {
        orderId: "ord-invalid-expiry",
        checkoutUrl: "https://pancake.waffo.ai/checkout/session#token=abc",
        expiresAt,
      },
      storage: storage as unknown as Storage,
      creditsBeforeCheckout: 0,
      nowMs: now,
      beforeNavigate,
      navigate,
    });

    expect(ok).toBe(false);
    expect(storage.getItem(CHECKOUT_RETURN_CONTEXT_KEY)).toBeNull();
    expect(beforeNavigate).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("writes checkout return context to both primary and secondary storage when provided", () => {
    const session = new StorageStub();
    const local = new StorageStub();
    const navigate = vi.fn();
    const beforeNavigate = vi.fn();

    const ok = completeCheckoutNavigation({
      body: {
        orderId: "ord-dual-storage",
        checkoutUrl: "https://pancake.waffo.ai/checkout/session#token=dual",
        expiresAt: "2026-11-11T08:20:00.000Z",
      },
      storage: session as unknown as Storage,
      secondaryStorage: local as unknown as Storage,
      returnUrl: "/zh/readings/deep?session=cast-dual",
      creditsBeforeCheckout: 1,
      nowMs: now,
      beforeNavigate,
      navigate,
    });

    expect(ok).toBe(true);
    expect(session.getItem(CHECKOUT_RETURN_CONTEXT_KEY)).not.toBeNull();
    expect(local.getItem(CHECKOUT_RETURN_CONTEXT_KEY)).toBe(session.getItem(CHECKOUT_RETURN_CONTEXT_KEY));
  });

  it("clears stale requestId on non-retryable 409 conflicts so the next click starts a fresh order", () => {
    const storage = new StorageStub();
    const ids = ["req-expired", "req-fresh"];
    const requestIdentity = createCheckoutRequestIdentityStore(
      storage as unknown as Storage,
      () => ids.shift() ?? "req-other",
    );

    expect(requestIdentity.getOrCreate("one")).toBe("req-expired");
    const message = handleCheckoutErrorOutcome({
      status: 409,
      body: { error: "CHECKOUT_EXPIRED", retryable: false },
      productKey: "one",
      locale: "zh-Hans",
      requestIdentity,
    });

    expect(message).toContain("再次点击");
    expect(requestIdentity.getOrCreate("one")).toBe("req-fresh");
  });

  it.each([
    ["retryable 409", 409, { error: "CHECKOUT_PROVIDER_OUTCOME_UNCERTAIN", retryable: true }],
    ["409 without retryable flag", 409, { error: "CHECKOUT_PROVIDER_OUTCOME_UNCERTAIN" }],
    ["503 outage", 503, { error: "CHECKOUT_UNAVAILABLE", retryable: true }],
    ["429 rate limit", 429, { error: "CHECKOUT_RATE_LIMITED", retryable: true }],
  ])("retains requestId for %s", (_label, status, body) => {
    const storage = new StorageStub();
    const ids = ["req-same", "req-should-not-mint"];
    const requestIdentity = createCheckoutRequestIdentityStore(
      storage as unknown as Storage,
      () => ids.shift() ?? "req-other",
    );

    expect(requestIdentity.getOrCreate("three")).toBe("req-same");
    handleCheckoutErrorOutcome({
      status,
      body,
      productKey: "three",
      locale: "en",
      requestIdentity,
    });

    expect(requestIdentity.getOrCreate("three")).toBe("req-same");
  });
});
