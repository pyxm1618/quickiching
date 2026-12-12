import { describe, expect, it } from "vitest";
import {
  checkoutFailurePresentation,
  createCheckoutRequestIdentityStore,
} from "./checkout-request-identity";

describe("checkout request identity", () => {
  it("keeps one transaction identity across retryable/unknown checkout attempts", () => {
    const backing = new Map<string, string>();
    const store = createCheckoutRequestIdentityStore({
      getItem: (key) => backing.get(key) ?? null,
      setItem: (key, value) => backing.set(key, value),
      removeItem: (key) => backing.delete(key),
    }, () => "request-a");

    expect(store.getOrCreate("one")).toBe("request-a");
    store.retain("one");
    expect(store.getOrCreate("one")).toBe("request-a");
  });

  it("clears the identity only after a confirmed checkout handoff", () => {
    const backing = new Map<string, string>();
    const ids = ["request-a", "request-b"];
    const store = createCheckoutRequestIdentityStore({
      getItem: (key) => backing.get(key) ?? null,
      setItem: (key, value) => backing.set(key, value),
      removeItem: (key) => backing.delete(key),
    }, () => ids.shift() ?? "request-c");

    expect(store.getOrCreate("three")).toBe("request-a");
    store.complete("three");
    expect(store.getOrCreate("three")).toBe("request-b");
  });

  it("presents HTTP 409 as an explicit safe conflict state rather than a generic outage", () => {
    expect(checkoutFailurePresentation(409)).toEqual({
      kind: "conflict",
      message: "This checkout is already being resolved. Your purchase identity was preserved; review or retry this same checkout instead of starting a new purchase.",
    });
  });

  it("keeps rate limit and generic transport failures distinct from checkout conflicts", () => {
    expect(checkoutFailurePresentation(429).kind).toBe("rate_limited");
    expect(checkoutFailurePresentation(503).kind).toBe("unavailable");
  });

  it("presents localized Chinese messages for 409, 429, and 503 without English leakage", () => {
    const conflict = checkoutFailurePresentation(409, "zh-Hans");
    expect(conflict.kind).toBe("conflict");
    expect(conflict.message).toBe("当前支付正在处理中。本次交易已保留，请复核或继续当前支付，无需重复发起新购买。");
    expect(conflict.message).not.toMatch(/[a-zA-Z]/);

    const rateLimited = checkoutFailurePresentation(429, "zh-Hans");
    expect(rateLimited.kind).toBe("rate_limited");
    expect(rateLimited.message).toBe("尝试支付过于频繁，请稍候再试。");
    expect(rateLimited.message).not.toMatch(/[a-zA-Z]/);

    const unavailable = checkoutFailurePresentation(503, "zh-Hans");
    expect(unavailable.kind).toBe("unavailable");
    expect(unavailable.message).toBe("暂时无法发起支付，请重试。");
    expect(unavailable.message).not.toMatch(/[a-zA-Z]/);
  });

  it("gives an actionable restart message when HTTP 409 is non-retryable", () => {
    const en = checkoutFailurePresentation(409, "en", { retryable: false });
    expect(en.kind).toBe("conflict");
    expect(en.message).toContain("Click again to start a new checkout");

    const zh = checkoutFailurePresentation(409, "zh-Hans", { retryable: false });
    expect(zh.kind).toBe("conflict");
    expect(zh.message).toContain("再次点击");
    expect(zh.message).not.toMatch(/[a-zA-Z]/);
  });
});
