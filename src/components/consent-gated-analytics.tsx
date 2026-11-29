"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import {
  ANALYTICS_CONSENT_STORAGE_KEY,
  analyticsPagePath,
  analyticsProvidersAllowed,
  analyticsReferrer,
  readStoredAnalyticsConsent,
  type AnalyticsConsentState,
} from "@/lib/analytics";

const AnalyticsConsent = dynamic(
  () => import("@/components/analytics-consent").then((module) => module.AnalyticsConsent),
  { ssr: false },
);

const GA_SCRIPT_ID = "google-analytics-loader";
const GA_AD_CONSENT = {
  ad_storage: "denied",
  ad_user_data: "denied",
  ad_personalization: "denied",
} as const;
const ANALYTICS_COOKIE_PREFIXES = ["_ga", "_clck", "_clsk"] as const;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    [key: `ga-disable-${string}`]: boolean | undefined;
  }
}

type AnalyticsPage = {
  page_location: string;
  page_path: string;
  page_referrer: string;
  page_title: string;
};

function startGa4(measurementId: string, page: AnalyticsPage): void {
  window.dataLayer = window.dataLayer ?? [];
  window.gtag = function gtag() {
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer?.push(arguments);
  };
  window.gtag("consent", "default", { ...GA_AD_CONSENT, analytics_storage: "granted" });
  window.gtag("set", "ads_data_redaction", true);
  window.gtag("js", new Date());
  window.gtag("config", measurementId, {
    ...page,
    send_page_view: false,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });
  if (!document.getElementById(GA_SCRIPT_ID)) {
    const script = document.createElement("script");
    script.id = GA_SCRIPT_ID;
    script.async = true;
    script.referrerPolicy = "no-referrer";
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`;
    document.head.append(script);
  }
}

function expireCookie(name: string, domain?: string): void {
  const domainPart = domain ? `; Domain=${domain}` : "";
  document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax${domainPart}`;
}

function clearAnalyticsCookies(): void {
  const hostname = window.location.hostname;
  const registrableHost = hostname.replace(/^www\./u, "");

  for (const cookie of document.cookie.split(";")) {
    const name = cookie.split("=", 1)[0]?.trim();
    if (!name || !ANALYTICS_COOKIE_PREFIXES.some((prefix) => name.startsWith(prefix))) continue;
    expireCookie(name);
    expireCookie(name, hostname);
    if (registrableHost !== hostname) expireCookie(name, `.${registrableHost}`);
  }
}

function suspendAnalytics(measurementId: string): void {
  window[`ga-disable-${measurementId}`] = true;
}

function stopAnalytics(measurementId: string | null): void {
  if (measurementId) suspendAnalytics(measurementId);
  // Keep the loaded tag and its dataLayer hook available for a later opt-in.
  if (window.dataLayer) window.dataLayer.length = 0;
  window.gtag?.("consent", "update", { ...GA_AD_CONSENT, analytics_storage: "denied" });
  clearAnalyticsCookies();
}

export function ConsentGatedAnalytics({
  gaMeasurementId,
}: {
  gaMeasurementId: string | null;
}) {
  const pathname = usePathname();
  const [consent, setConsent] = useState<AnalyticsConsentState | null>();

  useEffect(() => {
    const refreshStoredConsent = () => {
      const storedConsent = readStoredAnalyticsConsent();
      if (gaMeasurementId && storedConsent !== "granted") suspendAnalytics(gaMeasurementId);
      setConsent((previous) => storedConsent ?? (previous === "granted" ? "denied" : null));
    };
    const syncConsentAcrossTabs = (event: StorageEvent) => {
      if (event.key === ANALYTICS_CONSENT_STORAGE_KEY || event.key === null) refreshStoredConsent();
    };
    const syncRestoredPageConsent = (event: PageTransitionEvent) => {
      if (event.persisted) refreshStoredConsent();
    };

    refreshStoredConsent();
    window.addEventListener("storage", syncConsentAcrossTabs);
    window.addEventListener("pageshow", syncRestoredPageConsent);
    return () => {
      window.removeEventListener("storage", syncConsentAcrossTabs);
      window.removeEventListener("pageshow", syncRestoredPageConsent);
    };
  }, [gaMeasurementId]);

  useEffect(() => {
    if (consent === "denied") stopAnalytics(gaMeasurementId);
  }, [consent, gaMeasurementId]);

  useEffect(() => {
    if (!gaMeasurementId) return;
    return () => suspendAnalytics(gaMeasurementId);
  }, [gaMeasurementId]);

  useEffect(() => {
    if (!gaMeasurementId || consent === undefined) return;

    const pagePath = analyticsPagePath(pathname);
    const { origin, pathname: browserPath } = window.location;
    if (!analyticsProvidersAllowed(consent) || !pagePath || analyticsPagePath(browserPath) !== pagePath) {
      suspendAnalytics(gaMeasurementId);
      return;
    }

    const page = {
      page_location: `${origin}${pagePath}`,
      page_path: pagePath,
      page_referrer: analyticsReferrer(document.referrer, origin),
      page_title: document.title,
    };
    // Refresh the safe default fields without resetting the GA session.
    const disableKey = `ga-disable-${gaMeasurementId}` as const;
    if (window.gtag && document.getElementById(GA_SCRIPT_ID)) {
      window.gtag("config", gaMeasurementId, { ...page, update: true, send_page_view: false });
      if (window[disableKey]) {
        window[disableKey] = false;
        window.gtag("consent", "update", { ...GA_AD_CONSENT, analytics_storage: "granted" });
      }
    } else {
      window[disableKey] = false;
      startGa4(gaMeasurementId, page);
    }
    window.gtag?.("event", "page_view", { ...page, send_to: gaMeasurementId });
  }, [consent, gaMeasurementId, pathname]);

  return <AnalyticsConsent onConsentChange={setConsent} />;
}
