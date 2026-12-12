import { ZodError } from "zod";
import { isPaidDeepReadingCapabilityEnabled } from "@/server/generation/deep-reading-capability";
import { createProductionDeepReadingService } from "@/server/generation/deep-reading-composition";
import { resolveSession } from "@/lib/auth/session";
import { isStrictSameOriginRequest } from "@/server/http/origin-guard";
import { deepReadingRequestSchema } from "@/domain/generation/deep-reading-contract";
import {
  normalizeDeepReadingContext,
  normalizeDeepReadingViewModel,
} from "@/domain/generation/deep-reading-view-model";
import { readRequestBody, RequestBodyTooLargeError } from "@/server/http/read-request-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_REQUEST_BYTES = 16 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function headers(extra: Record<string, string> = {}): Headers {
  return new Headers({
    "Cache-Control": "no-store",
    "X-Robots-Tag": "noindex, nofollow",
    ...extra,
  });
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: headers() });
}

function notFound(): Response {
  return new Response("Not Found", {
    status: 404,
    headers: headers({ "Content-Type": "text/plain; charset=utf-8" }),
  });
}

function unauthorized(): Response {
  return new Response("Unauthorized", {
    status: 401,
    headers: headers({ "Content-Type": "text/plain; charset=utf-8" }),
  });
}

function forbidden(message = "Forbidden"): Response {
  return new Response(message, {
    status: 403,
    headers: headers({ "Content-Type": "text/plain; charset=utf-8" }),
  });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ castingId: string }> },
): Promise<Response> {
  if (!isPaidDeepReadingCapabilityEnabled()) return notFound();
  if (!isStrictSameOriginRequest(request)) return forbidden("Cross-site requests prohibited");

  let session: Awaited<ReturnType<typeof resolveSession>>;
  try {
    session = await resolveSession(request.headers, { allowUnavailable: false });
  } catch {
    return json({ error: "AUTH_UNAVAILABLE", retryable: true }, 503);
  }
  if (!session?.user?.id) return unauthorized();

  const { castingId } = await context.params;
  if (!UUID_RE.test(castingId)) {
    return json({ error: "INVALID_CASTING_ID", retryable: false }, 400);
  }

  let submittedRequest: unknown;
  try {
    submittedRequest = JSON.parse((await readRequestBody(request, MAX_REQUEST_BYTES)) || "{}") as unknown;
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return json({ error: "REQUEST_BODY_TOO_LARGE" }, 413);
    return json({ error: "INVALID_DEEP_READING_REQUEST", retryable: false }, 422);
  }
  const parsedRequest = deepReadingRequestSchema.safeParse(submittedRequest);
  if (!parsedRequest.success) {
    console.warn("[DEEP_READING_INPUT_INVALID]", parsedRequest.error.issues);
    return json({ error: "INVALID_DEEP_READING_REQUEST", retryable: false }, 422);
  }

  try {
    const service = await createProductionDeepReadingService();
    const result = await service.requestDeepReading({
      userId: session.user.id,
      castingId,
      locale: parsedRequest.data.locale,
    });

    const viewModel = result.output === undefined
      ? null
      : normalizeDeepReadingViewModel(result.output, result.snapshot);
    const presentationContext = normalizeDeepReadingContext(result.snapshot);
    if (result.status === "completed" && !viewModel) {
      throw new Error("DEEP_READING_REPORT_UNSUPPORTED");
    }

    let availableCredits: number | undefined;
    if (result.status === "timed_out") {
      try {
        const { loadEntitlementBalance } = await import("@/server/loaders");
        const balance = await loadEntitlementBalance({
          id: session.user.id,
          email: session.user.email ?? "",
        });
        availableCredits = balance.available;
      } catch {
        // Keep timed_out response resilient even if balance read transiently fails.
      }
    }

    return json({
      status: result.status,
      jobId: result.jobId,
      reservationId: result.reservationId,
      ...(viewModel ? { viewModel } : {}),
      ...(presentationContext ? { context: presentationContext } : {}),
      ...(typeof availableCredits === "number" ? { availableCredits } : {}),
      creditReservationCreated: result.creditReservationCreated,
    }, result.status === "completed" ? 200 : 202);
  } catch (error) {
    console.error("[DEEP_READING_ROUTE_ERROR]", error);
    if (error instanceof ZodError) {
      return json({ error: "INVALID_DEEP_READING_REQUEST", retryable: false }, 400);
    }
    const message = error instanceof Error ? error.message : "";
    if (message === "CASTING_NOT_FOUND" || message === "USER_NOT_FOUND" || message === "USER_NOT_FOUND_OR_DELETED") {
      return notFound();
    }
    if (message === "CASTING_NOT_READY") {
      return json({ error: "CASTING_NOT_READY", message: "Casting must be revealed before requesting deep reading", retryable: false }, 422);
    }
    if (message === "RISK_NEEDS_CLARIFICATION") {
      return json({ error: "RISK_NEEDS_CLARIFICATION", message: "Clarify the question before requesting Deep Reading", retryable: false }, 403);
    }
    if (message.startsWith("RISK_")) {
      return json({ error: "RISK_PROHIBITED", message: "This reading is restricted by risk assessment", retryable: false }, 403);
    }
    if (message === "INSUFFICIENT_CREDITS") {
      return json({ error: "INSUFFICIENT_CREDITS", retryable: false }, 402);
    }
    if (["QUESTION_DECRYPT_FAILED", "QUESTION_KEY_UNAVAILABLE", "CORE_QUESTION_REQUIRED"].includes(message)) {
      return json({ error: message, retryable: false }, 422);
    }
    if (message === "INVALID_DEEP_READING_REQUEST") return json({ error: message, retryable: false }, 422);
    if (message === "DEEP_READING_RATE_LIMITED") return json({ error: message, retryable: true }, 429);
    return json({ error: "DEEP_READING_FAILED", retryable: true }, 500);
  }
}

export async function GET(
  request: Request,
  context: { params: Promise<{ castingId: string }> },
): Promise<Response> {
  if (!isPaidDeepReadingCapabilityEnabled()) return notFound();

  let session: Awaited<ReturnType<typeof resolveSession>>;
  try {
    session = await resolveSession(request.headers, { allowUnavailable: false });
  } catch {
    return json({ error: "AUTH_UNAVAILABLE", retryable: true }, 503);
  }
  if (!session?.user?.id) return unauthorized();

  const { castingId } = await context.params;
  if (!UUID_RE.test(castingId)) {
    return json({ error: "INVALID_CASTING_ID", retryable: false }, 400);
  }

  try {
    const service = await createProductionDeepReadingService();
    const result = await service.getDeepReadingStatus({
      userId: session.user.id,
      castingId,
    });

    const viewModel = result.output === undefined
      ? null
      : normalizeDeepReadingViewModel(result.output, result.snapshot);
    const presentationContext = normalizeDeepReadingContext(result.snapshot);
    if (result.status === "completed" && !viewModel) {
      throw new Error("DEEP_READING_REPORT_UNSUPPORTED");
    }

    return json({
      status: result.status,
      ...(viewModel ? { viewModel } : {}),
      ...(presentationContext ? { context: presentationContext } : {}),
      ...(result.errorCode ? { errorCode: result.errorCode } : {}),
      ...(typeof result.availableCredits === "number" ? { availableCredits: result.availableCredits } : {}),
    }, 200);
  } catch (error) {
    if (error instanceof ZodError) {
      return json({ error: "INVALID_DEEP_READING_REQUEST", retryable: false }, 400);
    }
    const message = error instanceof Error ? error.message : "";
    if (message === "CASTING_NOT_FOUND" || message === "USER_NOT_FOUND" || message === "USER_NOT_FOUND_OR_DELETED") {
      return notFound();
    }
    return json({ error: "DEEP_READING_STATUS_FAILED", retryable: true }, 500);
  }
}
