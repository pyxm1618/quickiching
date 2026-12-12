import { beforeEach, describe, expect, it, vi } from "vitest";
import { WaffoWebhookError } from "@/server/payments/waffo-webhook";
import { WebhookServiceError } from "@/server/payments/webhook-service";

const mocks = vi.hoisted(() => ({
  enabled: true,
  reconcileEnabled: true,
  createService: vi.fn(),
  ingest: vi.fn(),
  startWorkflow: vi.fn(),
}));
const MAX_TEST_WEBHOOK_BYTES = 64 * 1024;

vi.mock("@/server/payments/capability", () => ({ isWebhookIngestionCapabilityEnabled: () => mocks.enabled }));
vi.mock("@/server/reconcile/capability", () => ({ isReconcileCapabilityEnabled: () => mocks.reconcileEnabled }));
vi.mock("@/server/payments/composition", () => ({ createProductionWaffoWebhookService: mocks.createService }));
vi.mock("@/server/payments/outbox-workflow-starter", () => ({ startPaymentOutboxWorkflow: mocks.startWorkflow }));

import { GET, POST } from "./route";

function request(body = "{\"signed\":true}", headers: Record<string, string> = {}) {
  return new Request("https://www.quickiching.com/api/webhooks/waffo", {
    method: "POST",
    headers: { "content-type": "application/json", "x-waffo-signature": "signed-header", ...headers },
    body,
  });
}

describe("CP4 Waffo webhook route", () => {
  beforeEach(() => {
    mocks.enabled = true;
    mocks.reconcileEnabled = true;
    mocks.ingest.mockReset().mockResolvedValue({ disposition: "accepted", duplicate: null, inboxId: "inbox-1" });
    mocks.createService.mockReset().mockResolvedValue({ ingest: mocks.ingest });
    mocks.startWorkflow.mockReset().mockResolvedValue("run-1");
  });

  it("returns capability-off 404 before reading body or composing storage", async () => {
    mocks.enabled = false;
    const response = await POST(request());
    expect(response.status).toBe(404);
    expect(mocks.createService).not.toHaveBeenCalled();
  });

  it("persists the exact signed body and starts durable outbox processing", async () => {
    const raw = "{ \"amount\": \"6.99\", \"buyer\": \"private\" }";
    const response = await POST(request(raw, { origin: "https://provider.waffo.example" }));
    expect(response.status).toBe(200);
    expect(mocks.ingest).toHaveBeenCalledWith(raw, "signed-header");
    expect(mocks.startWorkflow).toHaveBeenCalledWith("inbox-1");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("returns retryable 503 when durable processing cannot start after persistence", async () => {
    mocks.startWorkflow.mockRejectedValue(new Error("provider unavailable"));
    const response = await POST(request());
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: "WEBHOOK_PROCESSING_UNAVAILABLE", retryable: true });
  });

  it("allows ingestion-only mode without requiring Workflow", async () => {
    mocks.reconcileEnabled = false;
    expect((await POST(request())).status).toBe(200);
    expect(mocks.startWorkflow).not.toHaveBeenCalled();
  });

  it("rejects an oversized payload before composition", async () => {
    const response = await POST(request("x", { "content-length": String(65 * 1024) }));
    expect(response.status).toBe(413);
    expect(mocks.createService).not.toHaveBeenCalled();
  });

  it("maps signature and processing failures without echoing body, signature, or secrets", async () => {
    mocks.ingest.mockRejectedValue(new WaffoWebhookError("WEBHOOK_SIGNATURE_INVALID", false));
    const signatureFailure = await POST(request("private buyer payload"));
    expect(signatureFailure.status).toBe(401);
    const signatureBody = await signatureFailure.text();
    expect(signatureBody).not.toContain("private buyer");
    expect(signatureBody).not.toContain("signed-header");

    mocks.ingest.mockRejectedValue(new WebhookServiceError("WEBHOOK_PROCESSING_UNAVAILABLE", true));
    const transient = await POST(request("private buyer payload"));
    expect(transient.status).toBe(503);
    await expect(transient.json()).resolves.toEqual({ error: "WEBHOOK_PROCESSING_UNAVAILABLE", retryable: true });
  });

  it("acknowledges duplicate deliveries safely and restarts idempotent processing", async () => {
    mocks.ingest.mockResolvedValue({ disposition: "accepted", duplicate: "delivery", inboxId: "inbox-1" });
    expect((await POST(request())).status).toBe(200);
    expect(mocks.startWorkflow).toHaveBeenCalledWith("inbox-1");
  });

  it("acknowledges ignored events with 200 without starting the outbox workflow", async () => {
    mocks.ingest.mockResolvedValue({ disposition: "ignored", duplicate: null, inboxId: "inbox-ignored" });
    const response = await POST(request());
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ disposition: "ignored", duplicate: null });
    expect(mocks.startWorkflow).not.toHaveBeenCalled();
  });

  it("cancels a chunked body as soon as it crosses the byte limit without Content-Length", async () => {
    let cancelled = false;
    let sentOversizedChunk = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode("x".repeat(MAX_TEST_WEBHOOK_BYTES - 4))); },
      pull(controller) {
        if (sentOversizedChunk) return;
        sentOversizedChunk = true;
        controller.enqueue(new TextEncoder().encode("oversized"));
        setTimeout(() => { if (!cancelled) controller.close(); }, 50);
      },
      cancel() { cancelled = true; },
    });
    const response = await POST(new Request("https://www.quickiching.com/api/webhooks/waffo", {
      method: "POST",
      headers: { "content-type": "application/json", "x-waffo-signature": "signed-header" },
      body: stream,
      duplex: "half",
    } as RequestInit));
    expect(response.status).toBe(413);
    expect(cancelled).toBe(true);
    expect(mocks.createService).not.toHaveBeenCalled();
  });

  it("does not expose a GET webhook surface", async () => {
    const response = await GET();
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
  });
});
