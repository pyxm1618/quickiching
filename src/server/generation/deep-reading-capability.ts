import { isProductionCapabilityRuntime, resolveCommercialCapabilities } from "@/server/capabilities";

export function isPaidDeepReadingCapabilityEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  try {
    return resolveCommercialCapabilities(env, {
      production: isProductionCapabilityRuntime(env),
    }).capabilities.paidDeepReading.enabled;
  } catch {
    return false;
  }
}
