import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const user = await getCurrentUser({ allowUnavailable: true });
  if (!user) {
    redirect(`/zh/signin?callbackURL=${encodeURIComponent("/zh/account")}`);
  }
  redirect("/zh?account=open");
}
