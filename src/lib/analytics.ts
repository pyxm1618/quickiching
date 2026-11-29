import { routeForPath } from "@/i18n/routes";
import { isCanonicalProductionVercelDeployment } from "@/lib/vercel-deployment.mjs";

type AnalyticsEnvironment = Record<string, string | undefined>;

export type AnalyticsConfig = {
  gaMeasurementId: string | null;
  clarityProjectId: string | null;
};

const GA_MEASUREMENT_ID_PATTERN = /^G-[A-Z0-9]+$/;
const CLARITY_PROJECT_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

// Reviewed public browser identifiers for the canonical Quick I Ching production site.
// Production intentionally ignores any stale project-level public analytics overrides;
// local and Preview may still use explicit env values for isolated testing.
const PRODUCTION_GA_MEASUREMENT_ID = "G-NLFCDYQSJQ";
const PRODUCTION_CLARITY_PROJECT_ID = "xvz3gv8ics";

export const ANALYTICS_CONSENT_STORAGE_KEY = "quickiching:analytics-consent:v1";
export const ANALYTICS_CONSENT_OPEN_EVENT = "quickiching:open-analytics-consent";
export type AnalyticsConsentState = "granted" | "denied";

export function readStoredAnalyticsConsent(): AnalyticsConsentState | null {
  if (typeof window === "undefined") return null;
  try {
    const value = window.localStorage.getItem(ANALYTICS_CONSENT_STORAGE_KEY);
    if (value === "granted" || value === "denied") {
      return value;
    }
  } catch {
    // Ignore localStorage access failures in private browsing modes
  }
  return null;
}

function readOptionalAnalyticsId(
  name: string,
  rawValue: string | undefined,
  pattern: RegExp,
): string | null {
  const value = rawValue?.trim();
  if (!value) return null;
  if (!pattern.test(value)) {
    throw new Error(`${name} has an invalid format`);
  }
  return value;
}

export function getAnalyticsConfig(
  environment: AnalyticsEnvironment = process.env,
): AnalyticsConfig {
  // Only the canonical Vercel project receives the reviewed production IDs.
  // Staging and previews require explicit isolated IDs and otherwise stay disabled.
  if (isCanonicalProductionVercelDeployment(environment)) {
    return {
      gaMeasurementId: PRODUCTION_GA_MEASUREMENT_ID,
      clarityProjectId: PRODUCTION_CLARITY_PROJECT_ID,
    };
  }

  return {
    gaMeasurementId: readOptionalAnalyticsId(
      "NEXT_PUBLIC_GA_MEASUREMENT_ID",
      environment.NEXT_PUBLIC_GA_MEASUREMENT_ID,
      GA_MEASUREMENT_ID_PATTERN,
    ),
    clarityProjectId: readOptionalAnalyticsId(
      "NEXT_PUBLIC_CLARITY_PROJECT_ID",
      environment.NEXT_PUBLIC_CLARITY_PROJECT_ID,
      CLARITY_PROJECT_ID_PATTERN,
    ),
  };
}

export function analyticsProvidersAllowed(consent: AnalyticsConsentState | null): boolean {
  return consent === "granted";
}

// Use the public route registry so unknown slugs and transactional routes fail closed.
export function analyticsPagePath(pathname: string | null): string | null {
  if (!pathname) return null;
  const route = routeForPath(pathname);
  return Object.values(route?.paths ?? {}).find((path) =>
    path === pathname || (path !== "/" && `${path}/` === pathname),
  ) ?? null;
}

export function analyticsReferrer(referrer: string, siteOrigin: string): string {
  if (!referrer) return "";
  try {
    const url = new URL(referrer);
    if (url.protocol === "https:" || url.protocol === "http:") return `${url.origin}/`;
  } catch {
    // Use the site origin instead of letting the provider fall back to the raw referrer.
  }
  return `${siteOrigin}/`;
}
