import { isAuthCapabilityEnabled } from "@/server/auth/capability";
import { normalizeAuthRequestBody } from "@/server/auth/request";
import { readRequestBody, RequestBodyTooLargeError } from "@/server/http/read-request-body";

type AuthMethod = "GET" | "POST";

const MAX_AUTH_BYTES = 32 * 1024;

function unavailable(status = 404): Response {
  return new Response(status === 404 ? "Not Found" : "Authentication unavailable", {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

function payloadTooLarge(): Response {
  return new Response("Payload Too Large", {
    status: 413,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

function withNoStoreHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  headers.set("X-Robots-Tag", "noindex, nofollow");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function methodNotAllowed(): Response {
  return new Response("Method Not Allowed", {
    status: 405,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Allow": "GET, POST",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

async function dispatch(method: AuthMethod, request: Request): Promise<Response> {
  if (!isAuthCapabilityEnabled()) return unavailable();
  try {
    const { getAuthHandler } = await import("@/server/auth/server");
    let normalizedRequest = request;
    if (method === "POST" && request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
      const declaredLengthHeader = request.headers.get("content-length");
      if (declaredLengthHeader !== null) {
        const declaredLength = Number(declaredLengthHeader);
        if (!Number.isFinite(declaredLength) || declaredLength < 0) {
          throw new Error("AUTH_REQUEST_INVALID");
        }
        if (declaredLength > MAX_AUTH_BYTES) {
          return payloadTooLarge();
        }
      }
      let rawBody: string;
      try {
        rawBody = await readRequestBody(request, MAX_AUTH_BYTES);
      } catch (error) {
        if (error instanceof RequestBodyTooLargeError) return payloadTooLarge();
        throw new Error("AUTH_REQUEST_INVALID");
      }
      let body: unknown;
      try {
        body = JSON.parse(rawBody);
      } catch {
        throw new Error("AUTH_REQUEST_INVALID");
      }
      if (body === null || typeof body !== "object" || Array.isArray(body)) {
        throw new Error("AUTH_REQUEST_INVALID");
      }
      const baseURL = process.env.BETTER_AUTH_URL?.trim() || "http://localhost:3000";
      const normalizedHeaders = new Headers(request.headers);
      normalizedHeaders.delete("content-length");
      normalizedRequest = new Request(request.url, {
        method: request.method,
        headers: normalizedHeaders,
        body: JSON.stringify(normalizeAuthRequestBody(body as Record<string, unknown>, baseURL)),
      });
    }
    return withNoStoreHeaders(await getAuthHandler()[method](normalizedRequest));
  } catch (error) {
    if (error instanceof Error && [
      "AUTH_EMAIL_INVALID",
      "AUTH_CALLBACK_INVALID",
      "AUTH_REQUEST_INVALID",
    ].includes(error.message)) {
      return unavailable(400);
    }
    // Configuration and adapter failures never become a dev/memory fallback.
    return unavailable(503);
  }
}

export function GET(request: Request) {
  return dispatch("GET", request);
}

export function POST(request: Request) {
  return dispatch("POST", request);
}

async function rejectUnsupportedMethod(): Promise<Response> {
  return isAuthCapabilityEnabled() ? methodNotAllowed() : unavailable();
}

export function PATCH(_request: Request) {
  return rejectUnsupportedMethod();
}

export function PUT(_request: Request) {
  return rejectUnsupportedMethod();
}

export function DELETE(_request: Request) {
  return rejectUnsupportedMethod();
}
