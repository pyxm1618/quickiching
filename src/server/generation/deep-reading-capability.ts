import { resolveCommercialCapabilities } from "@/server/capabilities";

export function isPaidDeepReadingCapabilityEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  try {
    return resolveCommercialCapabilities(env, {
      production: env.NODE_ENV === "production",
    }).capabilities.paidDeepReading.enabled;
  } catch {
    return false;
  }
}
