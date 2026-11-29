import { ConsentGatedAnalytics } from "@/components/consent-gated-analytics";
import { getAnalyticsConfig } from "@/lib/analytics";

export function SiteAnalytics() {
  const { gaMeasurementId } = getAnalyticsConfig();
  // Clarity can collect page, referrer, and clicked URLs in the same SPA session.
  return <ConsentGatedAnalytics gaMeasurementId={gaMeasurementId} />;
}
