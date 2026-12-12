import { getCurrentUser } from "@/lib/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

async function lookupOwnedOrderStatus(
  user: { id: string; email: string },
  orderId: string,
): Promise<{ orderStatus: string | null; availableCredits?: number }> {
  if (!UUID_RE.test(orderId)) return { orderStatus: null };
  if (process.env.DATABASE_ADAPTER_MODE !== "postgres" || !process.env.DATABASE_URL) {
    return { orderStatus: null };
  }
  const [{ getPostgresClient }, { loadEntitlementBalance }] = await Promise.all([
    import("@/server/db/client"),
    import("@/server/loaders"),
  ]);
  const sql = getPostgresClient();
  const [rows, balance] = await Promise.all([
    sql<Array<{ status: string }>>`
      select status
      from payment_orders
      where id = ${orderId} and user_id = ${user.id}
      limit 1
    `,
    loadEntitlementBalance(user).catch(() => null),
  ]);
  const status = rows[0]?.status ? String(rows[0].status) : null;
  return {
    orderStatus: status,
    ...(balance ? { availableCredits: balance.available } : {}),
  };
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.searchParams.get("view") === "account") {
    try {
      const user = await getCurrentUser();
      if (!user) return Response.json({ error: "AUTH_REQUIRED" }, { status: 401, headers: NO_STORE_HEADERS });
      const { loadAccountModal } = await import("@/server/account/modal-loader");
      return Response.json(await loadAccountModal(user), { headers: NO_STORE_HEADERS });
    } catch {
      return Response.json({ error: "ACCOUNT_UNAVAILABLE" }, { status: 503, headers: NO_STORE_HEADERS });
    }
  }

  const requestedOrderId = url.searchParams.get("orderId")?.trim() ?? null;
  if (requestedOrderId !== null) {
    try {
      const user = await getCurrentUser({ allowUnavailable: false });
      if (!user) {
        return Response.json(
          { user: null, orderStatus: null },
          { headers: NO_STORE_HEADERS },
        );
      }
      const orderInfo = await lookupOwnedOrderStatus(user, requestedOrderId);
      return Response.json(
        {
          user: { id: user.id, email: user.email },
          ...orderInfo,
        },
        { headers: NO_STORE_HEADERS },
      );
    } catch {
      return Response.json(
        { error: "ORDER_LOOKUP_UNAVAILABLE" },
        { status: 503, headers: NO_STORE_HEADERS },
      );
    }
  }

  try {
    const user = await getCurrentUser({ allowUnavailable: true });
    return Response.json(
      { user: user ? { id: user.id, email: user.email } : null },
      { headers: NO_STORE_HEADERS },
    );
  } catch {
    return Response.json(
      requestedOrderId !== null ? { user: null, orderStatus: null } : { user: null },
      { headers: NO_STORE_HEADERS },
    );
  }
}
