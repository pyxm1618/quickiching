import { createHash, generateKeyPairSync, verify, type KeyObject } from "node:crypto";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createRefundCommandService, type RefundDispatchClaim } from "@/server/refunds/refund-command-service";
import {
  RefundWriteNotDispatchedError,
  RefundWriteRejectedError,
  type RefundProviderAuthority,
} from "./provider-authority";
import { createWaffoAuthority } from "./waffo-authority";

const REFUND_PATH = "/v1/actions/refund-ticket/create-ticket";
const MERCHANT_ID = "MER_0000000000000000000001";
const request: Parameters<RefundProviderAuthority["requestRefund"]>[0] = {
  environment: "test",
  storeId: "STO_0000000000000000000001",
  buyerIdentity: "synthetic-user",
  providerPaymentId: "PAY_0000000000000000000001",
  expectedProviderOrderId: "ORD_0000000000000000000001",
  merchantOrderReference: "11111111-1111-4111-8111-111111111111",
  expectedProviderProductId: "PROD_0000000000000000000001",
  amountMinor: 699,
  currency: "USD",
  reason: "合成退款原因：\"contract\"\nCustomer request",
  refundIntentId: "22222222-2222-4222-8222-222222222222",
};

type Credential = { privateKey: string; publicKey: KeyObject };
let credentials: Record<"test" | "prod", Credential>;
const nativeFetch = globalThis.fetch.bind(globalThis);
const cleanup: Array<() => Promise<void>> = [];

beforeAll(() => {
  // Ephemeral synthetic credentials only; never load merchant keys or .env.
  const synthetic = (): Credential => {
    const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
    return {
      privateKey: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      publicKey: pair.publicKey,
    };
  };
  credentials = { test: synthetic(), prod: synthetic() };
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Promise.all(cleanup.splice(0).map((close) => close()));
});

function payment(environment: "test" | "prod") {
  return {
    id: request.providerPaymentId,
    orderId: request.expectedProviderOrderId,
    status: "succeeded",
    orderMerchantExternalId: request.merchantOrderReference,
    snapshotAmountDetails: { currency: "USD", total: "6.99" },
    onetimeOrder: {
      id: request.expectedProviderOrderId,
      testMode: environment === "test",
      store: { id: request.storeId },
      onetimeProduct: { id: request.expectedProviderProductId },
    },
    subscriptionOrder: null,
  };
}

function ticket(overrides: Record<string, unknown> = {}) {
  return {
    id: "TKT_0000000000000000000001",
    status: "processing",
    subjectId: request.providerPaymentId,
    refundTicketMerchantExternalId: request.refundIntentId,
    ...overrides,
  };
}

type WireRequest = { path: string; method?: string; headers: IncomingHttpHeaders; body: string };

function signatureMatches(wire: WireRequest, publicKey: KeyObject): boolean {
  const signature = wire.headers["x-signature"];
  if (typeof signature !== "string") return false;
  // Independent oracle from the official canonical-request contract, not the SDK signer.
  const hash = createHash("sha256").update(wire.body).digest("base64");
  const canonical = `${wire.method}\n${wire.path}\n${wire.headers["x-timestamp"]}\n${hash}`;
  return verify("RSA-SHA256", Buffer.from(canonical), publicKey, Buffer.from(signature, "base64"));
}

async function fixture(options: {
  environment?: "test" | "prod";
  merchantId?: string;
  privateKey?: string;
  payments?: unknown[];
  refundStatus?: number;
  refundBody?: unknown;
  nonJson?: boolean;
  disconnect?: boolean;
  timeoutAfterResponse?: boolean;
} = {}) {
  const environment = options.environment ?? "test";
  const requests: WireRequest[] = [];
  const server = createServer(async (incoming, outgoing) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of incoming) chunks.push(Buffer.from(chunk));
      const wire = {
        path: incoming.url ?? "",
        method: incoming.method,
        headers: incoming.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      };
      requests.push(wire);
      const respond = (status: number, body: unknown) => {
        outgoing.writeHead(status, { "Content-Type": "application/json" });
        outgoing.end(JSON.stringify(body));
      };
      const errors = (message: string) => ({ data: null, errors: [{ message, layer: "gateway" }] });
      if (wire.headers.authorization) {
        respond(403, errors("Synthetic gateway: Merchant API Key required; Customer Bearer is forbidden"));
        return;
      }
      if (wire.headers["x-merchant-id"] !== MERCHANT_ID || !signatureMatches(wire, credentials[environment].publicKey)) {
        respond(401, errors("Synthetic gateway: invalid Merchant signature"));
        return;
      }
      if (wire.path === "/v1/graphql") {
        const payments = options.payments ?? [payment(environment)];
        respond(200, { data: { payments, paymentsCount: payments.length } });
      } else if (wire.path === "/v1/actions/auth/issue-session-token") {
        // Supports the old path solely to demonstrate RED, without live network access.
        respond(200, { data: { token: "synthetic-customer-token" } });
      } else if (wire.path === REFUND_PATH) {
        if (options.disconnect) incoming.socket.destroy();
        else if (options.nonJson) {
          outgoing.writeHead(options.refundStatus ?? 502, { "Content-Type": "text/plain" });
          outgoing.end("synthetic non-JSON response");
        } else {
          respond(options.refundStatus ?? 200, options.refundBody ?? { data: { ticket: ticket() } });
        }
      } else {
        respond(404, errors(`Unexpected synthetic endpoint: ${wire.path}`));
      }
    } catch {
      outgoing.writeHead(500);
      outgoing.end("synthetic fixture error");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("missing loopback address");
  cleanup.push(() => new Promise<void>((resolve, reject) => {
    server.closeAllConnections();
    server.close((error) => error ? reject(error) : resolve());
  }));
  const isolatedFetch: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== "https://api.waffo.ai") throw new Error("external network is forbidden");
    const response = await nativeFetch(`http://127.0.0.1:${address.port}${url.pathname}`, init);
    if (url.pathname === REFUND_PATH && options.timeoutAfterResponse) {
      throw new DOMException("synthetic timeout after dispatch", "TimeoutError");
    }
    return response;
  };
  // Defense in depth: even an SDK client that forgets config.fetch stays loopback-only.
  vi.stubGlobal("fetch", isolatedFetch);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const authority = createWaffoAuthority({
    environment,
    merchantId: options.merchantId ?? MERCHANT_ID,
    privateKey: options.privateKey ?? credentials[environment].privateKey,
    storeId: request.storeId,
    fetch: isolatedFetch,
  });
  return { authority, requests, refunds: () => requests.filter((wire) => wire.path === REFUND_PATH) };
}

describe("Waffo 0.19.1 Merchant refund HTTP authentication contract", () => {
  it("uses the locked SDK Merchant signature for the exact refund request without a Customer session", async () => {
    const fake = await fixture();
    const result = await fake.authority.requestRefund(request).catch((error: unknown) => error);

    const [wire] = fake.refunds();
    expect(wire.headers.authorization).toBeUndefined();
    expect(wire.headers["x-merchant-id"]).toBe(MERCHANT_ID);
    expect(fake.requests.map((wire) => wire.path)).toEqual(["/v1/graphql", REFUND_PATH]);
    expect(wire.method).toBe("POST");
    expect(wire.headers["content-type"]).toBe("application/json");
    expect(wire.headers["x-timestamp"]).toMatch(/^\d+$/);
    expect(Math.abs(Date.now() / 1000 - Number(wire.headers["x-timestamp"]))).toBeLessThan(60);
    expect(signatureMatches(wire, credentials.test.publicKey)).toBe(true);
    for (const header of ["authorization", "x-store-slug", "x-environment", "x-idempotency-key"]) {
      expect(wire.headers[header]).toBeUndefined();
    }
    expect(wire.body).toBe(JSON.stringify({
      paymentId: request.providerPaymentId,
      reason: request.reason,
      requestedAmount: { amount: "6.99", currency: "USD" },
      refundTicketMerchantExternalId: request.refundIntentId,
      metadata: { quickIChingRefundIntentId: request.refundIntentId },
    }));
    expect(result).toEqual({ providerTicketId: ticket().id, status: "processing" });
  });

  it.each(["test", "prod"] as const)("uses only the configured %s key, not a Customer environment header", async (environment) => {
    const fake = await fixture({ environment, privateKey: credentials[environment].privateKey.replace(/\n/g, "\\n") });
    await expect(fake.authority.requestRefund({ ...request, environment })).resolves.toMatchObject({ status: "processing" });
    expect(fake.refunds()).toHaveLength(1);
    for (const wire of fake.requests) {
      expect(signatureMatches(wire, credentials[environment].publicKey)).toBe(true);
      expect(signatureMatches(wire, credentials[environment === "test" ? "prod" : "test"].publicKey)).toBe(false);
      expect(wire.headers["x-environment"]).toBeUndefined();
    }
  });

  it.each([
    { name: "environment", change: { environment: "prod" } },
    { name: "store", change: { storeId: "STO_0000000000000000000002" } },
    { name: "payment", change: { providerPaymentId: "PAY_0000000000000000000002" } },
    { name: "provider order", change: { expectedProviderOrderId: "ORD_0000000000000000000002" } },
    { name: "merchant order reference", change: { merchantOrderReference: "wrong-order" } },
    { name: "product", change: { expectedProviderProductId: "PROD_0000000000000000000002" } },
    { name: "amount", change: { amountMinor: 698 } },
    { name: "currency", change: { currency: "EUR" } },
  ])("does not dispatch on a $name binding mismatch", async ({ change }) => {
    const fake = await fixture();
    await expect(fake.authority.requestRefund({ ...request, ...change } as typeof request))
      .rejects.toBeInstanceOf(RefundWriteNotDispatchedError);
    expect(fake.refunds()).toHaveLength(0);
    expect(fake.requests.some((wire) => wire.path.includes("issue-session-token"))).toBe(false);
  });

  it.each([
    { name: "provider environment", overrides: { onetimeOrder: { ...payment("test").onetimeOrder, testMode: false } } },
    { name: "provider store", overrides: { onetimeOrder: { ...payment("test").onetimeOrder, store: { id: "STO_other" } } } },
    { name: "provider amount", overrides: { snapshotAmountDetails: { currency: "USD", total: "7.00" } } },
    { name: "pending payment", overrides: { status: "pending" } },
    { name: "subscription", overrides: { subscriptionOrder: { id: request.expectedProviderOrderId } } },
  ])("keeps authoritative preflight fail-closed for $name", async ({ overrides }) => {
    const fake = await fixture({ payments: [{ ...payment("test"), ...overrides }] });
    await expect(fake.authority.requestRefund(request)).rejects.toBeInstanceOf(RefundWriteNotDispatchedError);
    expect(fake.refunds()).toHaveLength(0);
  });

  it("does not dispatch with another merchant identity or the other environment's key", async () => {
    for (const options of [
      { merchantId: "MER_0000000000000000000002" },
      { privateKey: credentials.prod.privateKey },
      { privateKey: "invalid-synthetic-private-key" },
    ]) {
      const fake = await fixture(options);
      await expect(fake.authority.requestRefund(request)).rejects.toBeInstanceOf(RefundWriteNotDispatchedError);
      expect(fake.refunds()).toHaveLength(0);
    }
  });

  it.each([
    { reason: " " },
    { refundIntentId: "x".repeat(129) },
    { providerPaymentId: "not-a-payment-short-id" },
  ])("retains local request validation before the refund POST: %j", async (change) => {
    const fake = await fixture({ payments: [{ ...payment("test"), id: change.providerPaymentId ?? request.providerPaymentId }] });
    await expect(fake.authority.requestRefund({ ...request, ...change })).rejects.toBeInstanceOf(RefundWriteNotDispatchedError);
    expect(fake.refunds()).toHaveLength(0);
  });

  it.each([400, 401, 403, 404, 422])("classifies structured HTTP %s as definite rejection, without retrying", async (status) => {
    const fake = await fixture({ refundStatus: status, refundBody: { data: null, errors: [{ message: "Synthetic rejection", layer: "gateway" }] } });
    const error = await fake.authority.requestRefund(request).catch((value: unknown) => value);
    expect(error).toBeInstanceOf(RefundWriteRejectedError);
    expect(error).toMatchObject({ code: "REFUND_PROVIDER_REJECTED", status });
    expect(fake.refunds()).toHaveLength(1);
  });

  it.each([408, 409, 429, 500, 503])("keeps structured HTTP %s uncertain and never retries", async (status) => {
    const fake = await fixture({ refundStatus: status, refundBody: { data: null, errors: [{ message: "Synthetic uncertain result", layer: "ticket" }] } });
    const error = await fake.authority.requestRefund(request).catch((value: unknown) => value);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(RefundWriteNotDispatchedError);
    expect(error).not.toBeInstanceOf(RefundWriteRejectedError);
    expect(fake.refunds()).toHaveLength(1);
  });

  it.each([
    { name: "non-JSON 400", options: { nonJson: true, refundStatus: 400 } },
    { name: "connection reset", options: { disconnect: true } },
    { name: "timeout after dispatch", options: { timeoutAfterResponse: true } },
    { name: "missing data", options: { refundBody: { data: null } } },
    { name: "wrong payment", options: { refundBody: { data: { ticket: ticket({ subjectId: "PAY_wrong" }) } } } },
    { name: "wrong correlation", options: { refundBody: { data: { ticket: ticket({ refundTicketMerchantExternalId: "wrong" }) } } } },
    { name: "SDK-labelled remote error", options: { refundStatus: 400, refundBody: { data: null, errors: [{ message: "Synthetic remote error", layer: "sdk" }] } } },
  ])("keeps $name in the possibly-dispatched class", async ({ options }) => {
    const fake = await fixture(options);
    const error = await fake.authority.requestRefund(request).catch((value: unknown) => value);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(RefundWriteNotDispatchedError);
    expect(error).not.toBeInstanceOf(RefundWriteRejectedError);
    expect(fake.refunds()).toHaveLength(1);
  });

  it.each(["accepted", "rejected", "unknown", "persistence failed"] as const)("keeps the command fence one-shot after a signed request is %s", async (outcome) => {
    const fake = await fixture(outcome === "rejected"
      ? { refundStatus: 403, refundBody: { data: null, errors: [{ message: "Synthetic rejection", layer: "gateway" }] } }
      : outcome === "unknown" ? { disconnect: true } : {});
    const claim: RefundDispatchClaim = {
      mode: "dispatch", refundId: request.refundIntentId, orderId: request.merchantOrderReference,
      userId: request.buyerIdentity, environment: request.environment,
      providerOrderId: request.expectedProviderOrderId, providerPaymentId: request.providerPaymentId,
      providerProductId: request.expectedProviderProductId, requestedMinor: request.amountMinor,
      currency: request.currency, reason: request.reason,
    };
    let fenced = false;
    const repository = {
      claimProviderDispatch: vi.fn(async () => {
        if (fenced) return { ...claim, mode: "read_only" as const };
        fenced = true;
        return claim;
      }),
      markProviderDispatchConfirmed: vi.fn(async () => {
        if (outcome === "persistence failed") throw new Error("synthetic persistence failure");
      }),
      markProviderDispatchAmbiguous: vi.fn(async () => undefined),
      releaseProviderDispatchNotSent: vi.fn(async () => undefined),
      markProviderDispatchRejected: vi.fn(async () => undefined),
    };
    const service = createRefundCommandService({ repository, provider: fake.authority, storeId: request.storeId });
    const results = await Promise.allSettled([
      service.execute(claim.refundId, "synthetic.operator"),
      service.execute(claim.refundId, "synthetic.operator"),
    ]);
    expect(results[0].status).toBe(outcome === "accepted" ? "fulfilled" : "rejected");
    expect(results[1]).toMatchObject({ status: "fulfilled", value: { outcome: "read_only" } });
    await expect(service.execute(claim.refundId, "synthetic.operator")).resolves.toEqual({ outcome: "read_only" });
    expect(fake.refunds()).toHaveLength(1);
    expect(repository.releaseProviderDispatchNotSent).not.toHaveBeenCalled();
    expect(repository.markProviderDispatchRejected).toHaveBeenCalledTimes(outcome === "rejected" ? 1 : 0);
    expect(repository.markProviderDispatchAmbiguous).toHaveBeenCalledTimes(outcome === "unknown" || outcome === "persistence failed" ? 1 : 0);
  });
});
