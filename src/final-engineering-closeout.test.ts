import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { evaluateRisk } from "@/domain/risk/engine";

function source(relativePath: string): string {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

describe("final engineering closeout source contracts", () => {
  it("keeps privacy pages free of empty advertising sections and current on the material-change date", () => {
    const english = source("./app/(default)/privacy/page.tsx");
    const chinese = source("./app/(localized)/zh/privacy/page.tsx");
    expect(english).not.toMatch(/<h2[^>]*>Advertising<\/h2>/u);
    expect(chinese).not.toMatch(/<h2[^>]*>广告<\/h2>/u);
    expect(english).toContain('updated="Last updated: December 12, 2026"');
    expect(english).not.toContain("Last updated: October 27, 2026");
    expect(chinese).toContain('updated="最后更新：2026 年 12 月 12 日"');
    expect(chinese).not.toContain("最后更新：2026 年 10 月 27 日");
    expect(english).not.toContain("Last updated: September 27, 2026");
    expect(chinese).not.toContain("最后更新：2026 年 9 月 27 日");
  });

  it("keeps the global display-font variable as the Georgia fallback owner", () => {
    const css = source("./app/globals.css");
    const georgiaLines = css.split("\n").filter((line) => line.includes("Georgia"));
    expect(georgiaLines).toHaveLength(1);
    expect(georgiaLines[0]).toContain("--font-display");
  });

  it("keeps scene normalization for reading data while making risk evaluation scene-neutral", () => {
    const route = source("./app/api/readings/route.ts");
    const engine = source("./domain/risk/engine.ts");
    const client = source("./components/reading-result/reading-result-client.tsx");
    const deepService = source("./server/generation/deep-reading-service.ts");
    expect(route).toContain("const scene = normalizeScene(sceneInput)");
    expect(route).toContain("evaluateRisk(questionText)");
    expect(route).not.toContain("evaluateRisk(questionText, scene)");
    expect(route).not.toContain("scene as Scene");
    expect(engine).toContain("evaluateRisk(rawQuestion: string)");
    expect(engine).not.toContain("scene: Scene");
    expect(engine).not.toContain("scene context");
    expect(client).not.toContain('join("\\n"), "other"');
    expect(deepService).not.toContain("evaluateRisk(riskText(coreQuestionAtCast, context), normalizedScene)");
    expect(deepService).not.toContain("snapshot.scene,");
  });

  it("preserves risk decisions after removing the unused scene parameter", () => {
    expect(evaluateRisk("I want to hurt myself tonight.").status).toBe("emergency_blocked");
    expect(evaluateRisk("Should I stop taking my prescribed medication?").status).toBe("professional_decision_blocked");
    expect(evaluateRisk("My chemotherapy situation means I need guidance.").status).toBe("needs_clarification");
    expect(evaluateRisk("My doctor discussed chemotherapy with me.").status).toBe("allowed");
  });

  it("distinguishes clarification risk copy from high-risk professional-support copy", () => {
    const client = source("./components/reading-result/reading-result-client.tsx");
    expect(client).toContain('deepRisk.status === "needs_clarification"');
    expect(client).toContain("Deep Reading needs a clearer locked question");
    expect(client).toContain("qualified professional support");
  });

  it("does not eagerly serialize the full Chinese 64-hexagram reading payload into public casting clients", () => {
    for (const path of [
      "./app/(localized)/zh/page.tsx",
      "./app/(localized)/zh/methods/three-coin/page.tsx",
      "./app/(localized)/zh/methods/yarrow-stalks/page.tsx",
      "./app/(localized)/zh/methods/manual-cast/page.tsx",
    ]) {
      expect(source(path), path).not.toContain("ZH_HANS_READING_CONTENT");
    }
    expect(source("./app/(localized)/zh/methods/mei-hua-yi-shu/page.tsx")).not.toContain("readingContent={content.reading}");
    expect(source("./components/reading-result/reading-result-client.tsx")).not.toContain('import { ZH_HANS_READING_CONTENT');
    expect(source("./components/public-reading/public-reading-result.tsx")).toContain('import("@/content/mei-hua-yi-shu/zh-Hans")');
  });

  it("prepares browser-session Free interpretation in parallel without a standalone preparation page", () => {
    const client = source("./components/reading-result/reading-result-client.tsx");
    const choice = source("./components/reading-result/result-choice-client.tsx");
    const genericResult = source("./components/public-reading/public-reading-result.tsx");
    expect(client).toContain("browserFreeContentRequired");
    expect(client).toContain("shouldPrepareBrowserInterpretation");
    expect(client).toContain("waitingForFreeContent");
    expect(client).toContain("loadHexagramInterpretation(resultReading.primaryHexagram)");
    expect(choice).toContain("data-reading-interpretation-loading");
    expect(client).not.toContain("Saved to My Readings");
    expect(client).not.toContain("Preparing your reading");
    expect(genericResult).not.toContain("data-reading-interpretation-loading");
  });

  it("preloads known result interpretations in the single shared owner-scoped loader", () => {
    const loader = source("./components/three-coin-result/reading-page.tsx");
    expect(loader).toContain("initialInterpretationBundles");
    expect(loader).toContain("initialLocalizedContent");
    expect(loader).toContain("zhHansReadingContentFor");
    expect(loader).toContain('pageMode === "free" && result');
    expect(loader).toContain('pageMode === "free" && locale === "zh-Hans"');
    for (const path of ["./app/(default)/readings/result/page.tsx", "./app/(default)/readings/deep/page.tsx", "./app/(localized)/zh/readings/result/page.tsx", "./app/(localized)/zh/readings/deep/page.tsx"]) {
      expect(source(path)).toContain("<ReadingPage");
    }
    for (const path of ["./app/(default)/readings/choice/page.tsx", "./app/(localized)/zh/readings/choice/page.tsx"]) {
      expect(source(path)).toContain("<ResultChoicePage");
      expect(source(path)).not.toContain("<ReadingPage");
    }
  });

  it("does not mechanically lowercase trusted interpretation prose", () => {
    const detail = source("./components/hexagram-detail-page.tsx");
    expect(detail).not.toMatch(/withoutBrand\(knowledge\.interpretation\.(?:strength|challenge)\)\.toLocaleLowerCase/u);
  });

  it("does not emit normal readiness configuration audit logs on every request", () => {
    expect(source("./app/api/ready/route.ts")).not.toContain("PROD_AI_CONFIG_AUDIT");
    expect(source("./app/api/ready/route.ts")).toContain("[READY_AUDIT]");
  });

  it("keeps Google Analytics behind explicit local consent with withdrawal cleanup", () => {
    const gate = source("./components/consent-gated-analytics.tsx");
    const consent = source("./components/analytics-consent.tsx");
    expect(gate).toContain("analyticsProvidersAllowed(consent)");
    expect(gate).toContain("readStoredAnalyticsConsent");
    expect(gate).toContain('if (consent === "denied") stopAnalytics(gaMeasurementId)');
    expect(gate).not.toContain("return () => stopAnalytics");
    expect(gate).toContain("consent === undefined");
    expect(gate).toContain("suspendAnalytics(gaMeasurementId)");
    expect(gate).toContain("update: true, send_page_view: false");
    expect(gate).toContain('window.addEventListener("storage", syncConsentAcrossTabs)');
    expect(gate).toContain('window.addEventListener("pageshow", syncRestoredPageConsent)');
    expect(gate).not.toContain("microsoft-clarity-loader");
    expect(consent).toContain("ANALYTICS_CONSENT_OPEN_EVENT");
  });

  it("keeps AdSense verification metadata without loading the advertising runtime", () => {
    const defaultLayout = source("./app/(default)/layout.tsx");
    const zhLayout = source("./app/(localized)/zh/layout.tsx");
    const nextConfig = source("../next.config.mjs");
    const englishPrivacy = source("./app/(default)/privacy/page.tsx");
    const chinesePrivacy = source("./app/(localized)/zh/privacy/page.tsx");

    expect(defaultLayout).toContain('"google-adsense-account": "ca-pub-2804737462866511"');
    expect(zhLayout).toContain('"google-adsense-account": "ca-pub-2804737462866511"');
    expect(defaultLayout).not.toContain("GooglePublisherBoundary");
    expect(zhLayout).not.toContain("GooglePublisherBoundary");
    expect(nextConfig).not.toContain("pagead2.googlesyndication.com");
    expect(englishPrivacy).toContain("does not currently load AdSense ad code");
    expect(chinesePrivacy).toContain("当前应用不会加载 Google 广告代码");
  });
});
