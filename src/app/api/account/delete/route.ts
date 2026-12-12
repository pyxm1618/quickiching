import { isAuthCapabilityEnabled } from "@/server/auth/capability";
import { resolveSession } from "@/lib/auth/session";
import { isStrictSameOriginRequest } from "@/server/http/origin-guard";
import { getCommercialDatabaseConnection } from "@/server/db/client";
import { createPostgresAccountRepository } from "@/server/account/postgres-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function responseHeaders(): Headers {
  return new Headers({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" });
}
function clearAccountCookies(headers: Headers): void {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  headers.append(
    "Set-Cookie",
    `better-auth.session_token=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax${secure}`,
  );
  headers.append(
    "Set-Cookie",
    "__Secure-better-auth.session_token=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax",
  );
  headers.append(
    "Set-Cookie",
    `iching_anon=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax${secure}`,
  );
}
function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: responseHeaders() });
}
function notFound(): Response { return new Response("Not Found", { status: 404, headers: responseHeaders() }); }

export async function POST(request: Request): Promise<Response> {
  if (!isAuthCapabilityEnabled()) return notFound();
  if (!isStrictSameOriginRequest(request)) return json({ error: "CSRF_REJECTED" }, 403);

  let session: Awaited<ReturnType<typeof resolveSession>>;
  try {
    session = await resolveSession(request.headers, { allowUnavailable: false });
  } catch {
    return json({ error: "AUTH_UNAVAILABLE" }, 503);
  }
  if (!session?.user?.id) return json({ error: "AUTH_REQUIRED" }, 401);

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) return json({ error: "ACCOUNT_DELETE_UNAVAILABLE" }, 503);
  try {
    const { client } = getCommercialDatabaseConnection(databaseUrl);
    await createPostgresAccountRepository({ sql: client }).deleteAccount(session.user.id);
    const headers = responseHeaders();
    clearAccountCookies(headers);
    return Response.json({ success: true }, { status: 200, headers });
  } catch {
    return json({ error: "ACCOUNT_DELETE_FAILED" }, 500);
  }
}

function methodNotAllowed(): Promise<Response> {
  return Promise.resolve(new Response("Method Not Allowed", {
    status: 405,
    headers: new Headers({ ...Object.fromEntries(responseHeaders()), Allow: "POST" }),
  }));
}
export const GET = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
