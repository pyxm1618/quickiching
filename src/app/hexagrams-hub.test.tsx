import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { HOME_H1 } from "@/lib/seo";
import { HEXAGRAM_SEO_REGISTRY } from "@/content/hexagrams/seo";
import EnglishHexagramsHubPage from "@/app/(default)/hexagrams/page";
import ChineseHexagramsHubPage from "@/app/(localized)/zh/hexagrams/page";
import EnglishHomePage from "@/app/(default)/page";
import ChineseHomePage from "@/app/(localized)/zh/page";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));


function visibleAnchorText(anchor: string): string {
  return anchor.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim();
}

function anchorFor(html: string, href: string, primary: string): string | undefined {
  const escapedHref = href.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const escapedPrimary = primary.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const match = html.match(new RegExp(`<a\\b[^>]*(?:href=["']${escapedHref}["'][^>]*data-seo-inbound-anchor=["']${escapedPrimary}["']|data-seo-inbound-anchor=["']${escapedPrimary}["'][^>]*href=["']${escapedHref}["'])[^>]*>[\\s\\S]*?<\\/a>`, "iu"));
  return match?.[0];
}

function visibleText(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/giu, " ")
    .replace(/<style\b[\s\S]*?<\/style>/giu, " ")
    .replace(/<[^>]+>/gu, " ")
    .replace(/&(?:amp|lt|gt|quot|apos|nbsp);/giu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function renderWithClassicReact(element: React.ReactNode): string {
  const classicGlobal = globalThis as typeof globalThis & { React?: typeof React };
  const previousReact = classicGlobal.React;
  classicGlobal.React = React;
  try {
    return renderToStaticMarkup(element);
  } finally {
    if (previousReact) classicGlobal.React = previousReact;
    else Reflect.deleteProperty(classicGlobal, "React");
  }
}

describe("hexagram hub inbound anchors", () => {
  it("places every exact Primary in a real Hub-to-detail anchor", () => {
    const hubs = [
      { locale: "en" as const, html: renderToStaticMarkup(<EnglishHexagramsHubPage />), prefix: "/hexagrams/" },
      { locale: "zh-Hans" as const, html: renderToStaticMarkup(<ChineseHexagramsHubPage />), prefix: "/zh/hexagrams/" },
    ];

    for (const hub of hubs) {
      for (const entry of HEXAGRAM_SEO_REGISTRY.filter((candidate) => candidate.locale === hub.locale)) {
        const anchor = anchorFor(hub.html, hub.prefix + entry.slug, entry.primaryKeyword);
        expect(anchor, `${entry.locale} ${entry.number} ${entry.canonicalUrl}`).toBeDefined();
        expect(visibleAnchorText(anchor ?? "")).toContain(entry.primaryKeyword);
      }
    }
  });

  it("keeps each locale home as the confirmed single-stage entry while hubs retain all 64 detail routes", () => {
    const englishHome = renderWithClassicReact(<EnglishHomePage />);
    const chineseHome = renderWithClassicReact(<ChineseHomePage />);
    const englishHub = renderToStaticMarkup(<EnglishHexagramsHubPage />);
    const chineseHub = renderToStaticMarkup(<ChineseHexagramsHubPage />);

    expect(englishHome).toContain('data-three-coin-ritual="true"');
    expect(englishHome).toContain('data-experience-stage="landing"');
    expect(englishHome).toContain('data-three-coin-presentation="ritual"');
    expect(englishHome).not.toContain("data-three-coin-home-stage");
    const heading = englishHome.match(/<h1[^>]*>([\s\S]*?)<\/h1>/u)?.[1].replace(/<[^>]+>/gu, "");
    expect(heading).toBe(HOME_H1);
    expect(chineseHome).toContain('data-three-coin-ritual="true"');
    expect(chineseHome).toContain('data-experience-stage="landing"');
    expect(chineseHome).toContain('data-three-coin-presentation="ritual"');
    expect(chineseHome).not.toContain("data-three-coin-home-stage");
    expect(englishHub).toContain('data-seo-home-link="/"');
    expect(chineseHub).toContain('data-seo-home-link="/zh"');

    expect((englishHub.match(/data-seo-inbound-anchor=/gu) ?? [])).toHaveLength(64);
    expect((chineseHub.match(/data-seo-inbound-anchor=/gu) ?? [])).toHaveLength(64);
  });

  it("removes all pending-research TDH contracts from the Chinese Hub", () => {
    const chineseHub = renderToStaticMarkup(<ChineseHexagramsHubPage />);
    expect(chineseHub).not.toContain("PENDING_RESEARCH");
  });

  it("renders both locales through the single immersive Hub and removes the legacy Grid/CTA surfaces", () => {
    const englishHub = renderToStaticMarkup(<EnglishHexagramsHubPage />);
    const chineseHub = renderToStaticMarkup(<ChineseHexagramsHubPage />);

    expect(englishHub).toContain("data-hexagrams-immersive-page");
    expect(chineseHub).toContain("data-hexagrams-immersive-page");
    expect(englishHub).toContain('data-hexagrams-locale="en"');
    expect(chineseHub).toContain('data-hexagrams-locale="zh-Hans"');
    expect((englishHub.match(/data-wheel-index=/gu) ?? [])).toHaveLength(64);
    expect((chineseHub.match(/data-wheel-index=/gu) ?? [])).toHaveLength(64);
    expect((englishHub.match(/data-scroll-hexagram=/gu) ?? [])).toHaveLength(64);
    expect((chineseHub.match(/data-scroll-hexagram=/gu) ?? [])).toHaveLength(64);

    for (const html of [englishHub, chineseHub]) {
      expect(html).not.toContain("Open hexagram detail");
      expect(html).not.toContain("Use the hexagrams in a reading");
      expect(html).not.toContain("从问题开始起卦");
      expect(html).not.toMatch(/查看第\s*\d+\s*卦详情/u);
    }
    expect(chineseHub).not.toContain("coreMeaning");
  });

  it("keeps each hexagram hub in its own visible language", () => {
    const englishCopy = visibleText(renderToStaticMarkup(<EnglishHexagramsHubPage />));
    const chineseCopy = visibleText(renderToStaticMarkup(<ChineseHexagramsHubPage />));
    expect(englishCopy).not.toMatch(/\p{Script=Han}/u);
    expect(chineseCopy).not.toMatch(/\b\p{Script=Latin}{2,}\b/u);
    expect(englishCopy).not.toMatch(/Quick ?I ?Ching/iu);
    expect(chineseCopy).not.toMatch(/Quick ?I ?Ching/iu);
  });

  it("disables automatic prefetching on the 64 visually hidden SEO detail links", () => {
    const source = readFileSync(new URL("./(default)/hexagrams/hexagrams-experience.tsx", import.meta.url), "utf8");
    const seoLink = /<Link[\s\S]*?data-seo-inbound-anchor=\{item\.primaryKeyword\}[\s\S]*?>/u.exec(source)?.[0] ?? "";
    expect(seoLink).toContain("prefetch={false}");
  });
});
