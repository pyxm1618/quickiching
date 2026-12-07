import "@/components/public-reading/ritual.css";
import React from "react";
import { visualRuntimeAssets } from "@/lib/visual-runtime-assets";
import { getCurrentUser } from "@/lib/auth/session";
import { loadCastingView, loadEntitlementBalance } from "@/server/loaders";
import { ReadingResultClient } from "@/components/reading-result/reading-result-client";
import { loadHexagramInterpretation } from "@/domain/interpretation/v2/load-interpretation";
import { zhHansReadingContentFor } from "@/content/mei-hua-yi-shu/zh-Hans";
import {
  normalizeDeepReadingContext,
  normalizeDeepReadingViewModel,
} from "@/domain/generation/deep-reading-view-model";
import { HISTORICAL_MEI_HUA_METHOD, isHistoricalDeepReadingSnapshot } from "@/domain/generation/deep-reading-history";
import { HistoricalReading } from "./historical-reading";

// Both pages and all methods share this owner-scoped loader and client.
export async function ReadingPage({ searchParams, locale = "en", pageMode = "free" }: {
  searchParams?: Promise<{ session?: string }>;
  locale?: "en" | "zh-Hans";
  pageMode?: "free" | "deep";
}) {
  const query = searchParams ? await searchParams : undefined;
  const sessionId = query?.session?.trim() || undefined;
  const user = await getCurrentUser({ allowUnavailable: true });
  const shouldLoadPaidEntitlement = pageMode === "deep" && Boolean(user);
  const shouldLoadDurableCasting = Boolean(sessionId) && Boolean(user);
  const [balance, castingView] = await Promise.all([
    shouldLoadPaidEntitlement ? loadEntitlementBalance() : Promise.resolve({ available: 0, expiringSoon: 0 }),
    shouldLoadDurableCasting && sessionId
      ? loadCastingView(sessionId).catch((error) => {
          // A browser-completed Free Reading must remain usable when account
          // persistence is unavailable. Deep Reading still fails closed.
          if (pageMode === "free") return null;
          throw error;
        })
      : Promise.resolve(null),
  ]);
  const result = castingView?.result;
  const initialDeepReadingViewModel = castingView?.reading?.report
    ? normalizeDeepReadingViewModel(castingView.reading.report, castingView.reading.snapshot)
    : null;
  const initialDeepReadingContext = normalizeDeepReadingContext(castingView?.reading?.snapshot);
  const snapshot = castingView?.reading?.snapshot;
  if (snapshot && isHistoricalDeepReadingSnapshot(snapshot)) {
    if (!castingView?.owns || !initialDeepReadingViewModel) throw new Error("DEEP_READING_REPORT_UNSUPPORTED");
    return <HistoricalReading castingId={castingView.session.id} snapshot={snapshot} model={initialDeepReadingViewModel} locale={locale} pageMode={pageMode} />;
  }
  if (castingView?.session.method === HISTORICAL_MEI_HUA_METHOD) throw new Error("DEEP_READING_CONTEXT_SNAPSHOT_REQUIRED");
  const initialInterpretationBundles = pageMode === "free" && result ? {
    primary: await loadHexagramInterpretation(result.primaryHexagramNumber),
    relating: result.relatingHexagramNumber === null ? null : await loadHexagramInterpretation(result.relatingHexagramNumber),
  } : undefined;
  const initialLocalizedContent = pageMode === "free" && locale === "zh-Hans" && result ? zhHansReadingContentFor([
    result.primaryHexagramNumber,
    ...(result.relatingHexagramNumber === null ? [] : [result.relatingHexagramNumber]),
  ]) : undefined;
  const client = <ReadingResultClient pageMode={pageMode} locale={locale} initialSessionId={sessionId}
    initialUser={user ? {id:user.id,email:user.email} : null} initialCredits={balance.available}
    initialInterpretationBundles={initialInterpretationBundles} initialLocalizedContent={initialLocalizedContent}
    initialCastingView={castingView ? {
      castingId: castingView.session.id, method: castingView.session.method,
      algorithmVersion: result?.algorithmVersion, methodCalculation: result?.methodCalculation,
      createdAt: castingView.session.createdAt.toISOString(),
      context: castingView.context, lineValuesBottomUp: result?.lineValues ?? null,
      deepReadingViewModel: initialDeepReadingViewModel,
      deepReadingContext: initialDeepReadingContext,
      owns: castingView.owns,
    } : null} />;

  if (pageMode === "deep") return client;

  const hasDurableInitialResult = Boolean(castingView?.owns && result);
  return <div data-realm="chamber" className="ritual-result-scene">
    {hasDurableInitialResult ? (
      <>
        <link rel="preload" as="image" href={visualRuntimeAssets.resultDesktop} media="(min-width:801px)" fetchPriority="high" />
        <link rel="preload" as="image" href={visualRuntimeAssets.resultMobile} media="(max-width:800px)" fetchPriority="high" />
        <link rel="preload" as="image" href="/navigation/scroll-64-hexagrams-no-text.webp" media="(max-width:800px)" />
      </>
    ) : (
      <link rel="preload" as="image" href="/result-choice/primary-stone.avif" fetchPriority="high" />
    )}
    <div className="ritual-room" aria-hidden="true" />
    {client}
  </div>;
}
