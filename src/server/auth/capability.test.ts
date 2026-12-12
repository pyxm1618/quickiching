import { describe, expect, it } from "vitest";
import { authCapabilityStatus, isAuthCapabilityEnabled } from "./capability";
import { isPaidDeepReadingCapabilityEnabled } from "@/server/generation/deep-reading-capability";
import { isReconcileCapabilityEnabled } from "@/server/reconcile/capability";

const baseAuthEnv = {
  COMMERCIAL_V2_AUTH_ENABLED: "true",
  AUTH_ADAPTER_MODE: "better-auth",
  DATABASE_ADAPTER_MODE: "postgres",
  DATABASE_URL: "postgresql://quickiching@db.example.com/quickiching",
  QUESTION_FINGERPRINT_KEYS: "v1:fingerprint-key-material-1",
  QUESTION_ENCRYPTION_KEYS: "v1:encryption-key-material-2",
  RESULT_INTEGRITY_KEYS: "v1:integrity-key-material-3",
  BETTER_AUTH_SECRET: "0123456789abcdef0123456789abcdef",
  ANONYMOUS_OWNER_KEYS: "v1:anonymous-key-material-4",
  BETTER_AUTH_URL: "http://localhost:3000",
  GOOGLE_CLIENT_ID: "google-client-id",
  GOOGLE_CLIENT_SECRET: "google-client-secret",
  RESEND_API_KEY: "re_test_key",
  EMAIL_FROM: "Quick I Ching <noreply@example.com>",
};

describe("capability production gating and fail-closed parsing", () => {
  it("enforces production invariants for authCapabilityStatus and isAuthCapabilityEnabled", () => {
    expect(isAuthCapabilityEnabled({ ...baseAuthEnv, NODE_ENV: "development" })).toBe(true);

    const prodWithHttp = authCapabilityStatus({ ...baseAuthEnv, NODE_ENV: "production" });
    expect(prodWithHttp?.enabled).toBe(false);
    expect(isAuthCapabilityEnabled({ ...baseAuthEnv, NODE_ENV: "production" })).toBe(false);

    const prodValid = authCapabilityStatus({
      ...baseAuthEnv,
      NODE_ENV: "production",
      BETTER_AUTH_URL: "https://www.quickiching.com",
      APP_BASE_URL: "https://www.quickiching.com",
      NEXT_PUBLIC_APP_URL: "https://www.quickiching.com",
    });
    expect(prodValid?.enabled).toBe(true);

    // Local CI fixture servers running `next start` with AUTH_BROWSER_FIXTURE=1 use http://127.0.0.1,
    // while explicit production deployment env (APP_ENV/VERCEL_ENV=production) still fails closed.
    expect(isAuthCapabilityEnabled({
      ...baseAuthEnv,
      NODE_ENV: "production",
      AUTH_BROWSER_FIXTURE: "1",
    })).toBe(true);
    expect(isAuthCapabilityEnabled({
      ...baseAuthEnv,
      NODE_ENV: "production",
      APP_ENV: "production",
      AUTH_BROWSER_FIXTURE: "1",
    })).toBe(false);
    expect(isAuthCapabilityEnabled({
      ...baseAuthEnv,
      NODE_ENV: "production",
      VERCEL_ENV: "production",
      AUTH_BROWSER_FIXTURE: "1",
    })).toBe(false);
  });

  it("enforces production HTTPS invariants for paid deep reading capability", () => {
    const baseDeepReadingEnv = {
      ...baseAuthEnv,
      BETTER_AUTH_URL: "https://www.quickiching.com",
      APP_BASE_URL: "https://www.quickiching.com",
      NEXT_PUBLIC_APP_URL: "https://www.quickiching.com",
      COMMERCIAL_V2_RECONCILE_ENABLED: "true",
      COMMERCIAL_V2_PAID_DEEP_READING_ENABLED: "true",
      WORKFLOW_ADAPTER_MODE: "vercel",
      CRON_SECRET: "cron-secret-value",
      AI_ADAPTER_MODE: "ai-sdk",
      AI_GATEWAY_API_KEY: "ai-key",
      AI_GATEWAY_BASE_URL: "http://gateway.internal",
      AI_SDK_GATEWAY_BASE_URL: "http://sdk-gateway.internal",
      APP_SECRET: "abcdef0123456789abcdef0123456789",
      AI_MODEL_OUTPUT_REVIEW: "review-model",
      AI_MODEL_DEEP_READING: "deep-model",
      AI_MAX_OUTPUT_TOKENS: "4096",
      AI_MAX_REVIEW_OUTPUT_TOKENS: "1024",
      SESSION_SIGNING_KEYS: "v1:session-signing-key-5",
    };

    expect(isPaidDeepReadingCapabilityEnabled({ ...baseDeepReadingEnv, NODE_ENV: "development" })).toBe(true);
    expect(isPaidDeepReadingCapabilityEnabled({ ...baseDeepReadingEnv, NODE_ENV: "production" })).toBe(false);
    expect(isPaidDeepReadingCapabilityEnabled({
      ...baseDeepReadingEnv,
      NODE_ENV: "production",
      AI_GATEWAY_BASE_URL: "https://gateway.example.com",
      AI_SDK_GATEWAY_BASE_URL: "https://sdk-gateway.example.com",
    })).toBe(true);
  });

  it("fails closed without throwing on malformed capability flags", () => {
    expect(authCapabilityStatus({ COMMERCIAL_V2_AUTH_ENABLED: "maybe" })).toBeNull();
    expect(isAuthCapabilityEnabled({ COMMERCIAL_V2_AUTH_ENABLED: "maybe" })).toBe(false);
    expect(isPaidDeepReadingCapabilityEnabled({ COMMERCIAL_V2_PAID_DEEP_READING_ENABLED: "maybe" })).toBe(false);
    expect(isReconcileCapabilityEnabled({ COMMERCIAL_V2_RECONCILE_ENABLED: "maybe" })).toBe(false);
  });
});
