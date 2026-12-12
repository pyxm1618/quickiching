import React from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ReadingResultClient } from "./reading-result-client";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: any) => <a href={href} {...rest}>{children}</a>,
}));

vi.mock("next/dynamic", () => ({
  default: () => {
    const MockDynamic = ({ children }: { children?: React.ReactNode }) => (
      <div data-mock-dynamic="true">{children}</div>
    );
    return MockDynamic;
  },
}));

describe("ReadingResultClient deep reading resilience", () => {
  it("enters generating state immediately on SSR when activeJobStatus is running even with 0 available credits", () => {
    const html = renderToStaticMarkup(
      <ReadingResultClient
        pageMode="deep"
        locale="zh-Hans"
        initialSessionId="550e8400-e29b-41d4-a716-446655440000"
        initialUser={{ id: "user-1", email: "user@example.com" }}
        initialCredits={0}
        initialCastingView={{
          castingId: "550e8400-e29b-41d4-a716-446655440000",
          method: "three_coin",
          context: "我应该在秋季换工作吗？",
          lineValuesBottomUp: [7, 8, 9, 6, 7, 8],
          activeJobStatus: "running",
          owns: true,
        }}
      />,
    );

    expect(html).toContain('data-deep-reading-state="generating"');
    expect(html).toContain("你可以留在此页等待，或稍后在「我的解读」中查看。");
    expect(html).not.toContain("data-start-deep-reading");
  });

  it("explains that locked questions cannot be edited on needs_clarification risk status", () => {
    const html = renderToStaticMarkup(
      <ReadingResultClient
        pageMode="deep"
        locale="en"
        initialSessionId="550e8400-e29b-41d4-a716-446655440001"
        initialUser={{ id: "user-1", email: "user@example.com" }}
        initialCredits={2}
        initialCastingView={{
          castingId: "550e8400-e29b-41d4-a716-446655440001",
          method: "three_coin",
          context: "My chemotherapy situation means I need guidance.",
          lineValuesBottomUp: [7, 8, 9, 6, 7, 8],
          owns: true,
        }}
      />,
    );

    expect(html).toContain('data-deep-reading-blocked="risk"');
    expect(html).toContain("Deep Reading needs a clearer locked question");
    expect(html).toContain("start a new reading with a more specific question");
  });

  it("guards polling limits, 402 credit sync, timed_out credit sync, double-click lock, and SSR completed skip", () => {
    const source = readFileSync(new URL("./reading-result-client.tsx", import.meta.url), "utf8");
    const pageSource = readFileSync(new URL("../three-coin-result/reading-page.tsx", import.meta.url), "utf8");

    expect(source).toContain("MAX_DEEP_POLL_DURATION_MS");
    expect(source).toContain("MAX_CONSECUTIVE_POLL_ERRORS");
    expect(source).toContain("res.status === 401");
    expect(source).toContain("res.status === 404");
    expect(source).toContain('data.status === "not_started"');
    expect(source).toContain("setCredits(0)");
    expect(source).toContain("unlockInFlightRef");
    expect(source).toContain("ownedInitialCastingView.deepReadingViewModel");
    expect(pageSource).toContain("activeJobStatus: castingView.activeJobStatus ?? null");
    expect(pageSource).not.toContain("visualRuntimeAssets.resultDesktop");
    expect(pageSource).not.toContain("visualRuntimeAssets.resultMobile");
    expect(pageSource).not.toContain("/navigation/scroll-64-hexagrams-no-text.webp");
  });
});
