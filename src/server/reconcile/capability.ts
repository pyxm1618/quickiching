import { resolveCommercialCapabilities } from "@/server/capabilities";

export function isReconcileCapabilityEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  try {
    return resolveCommercialCapabilities(env, {
      production: env.NODE_ENV === "production",
    }).capabilities.reconcile.enabled;
  } catch {
    return false;
  }
}
