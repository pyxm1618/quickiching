import { isProductionCapabilityRuntime, resolveCommercialCapabilities } from "@/server/capabilities";

export function isReconcileCapabilityEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  try {
    return resolveCommercialCapabilities(env, {
      production: isProductionCapabilityRuntime(env),
    }).capabilities.reconcile.enabled;
  } catch {
    return false;
  }
}
