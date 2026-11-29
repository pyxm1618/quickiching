import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PublishedCastingGuide, PublishedCastingGuideJump } from "./published-casting-guide";

const CASES = [
  {
    method: "three-coin", values: "7 · 8 · 9 · 7 · 6 · 8",
    primary: "55-abundance", relating: "17-following",
    moving: ["Lines 3 and 5", "第 3、5 爻"],
    passage: ["ask one teammate", "找一位同事"],
    resources: [
      "/guides/how-to-ask-the-i-ching",
      "/guides/changing-lines",
      "/guides/primary-relating-hexagrams",
      "/methods/mei-hua-yi-shu",
      "/methods/manual-cast",
    ],
  },
  {
    method: "mei-hua", values: "7 · 8 · 7 · 9 · 7 · 7",
    primary: "13-fellowship", relating: "37-the-family",
    moving: ["Line 4", "第 4 爻"],
    passage: ["20:00 in Shanghai", "上海当地时间 20:00"],
    resources: ["/guides/changing-lines", "/methods/manual-cast"],
  },
  {
    method: "manual", values: "9 · 8 · 8 · 8 · 8 · 8",
    primary: "24-return", relating: "2-the-receptive",
    moving: ["Line 1", "第 1 爻"],
    passage: ["Enter Six Lines", "选择本卦 + 动爻"],
    resources: ["/guides/changing-lines", "/guides/primary-relating-hexagrams"],
  },
] as const;

describe("public casting examples", () => {
  for (const [locale, prefix, language] of [["en", "", 0], ["zh-Hans", "/zh", 1]] as const) {
    for (const example of CASES) {
      it(`publishes a complete ${locale} ${example.method} example and local links in server markup`, () => {
        const html = renderToStaticMarkup(<PublishedCastingGuide method={example.method} locale={locale} />);
        expect(html).toContain('id="casting-guide"');
        expect(html).toContain(example.values);
        expect(html).toContain(example.moving[language]);
        expect(html).toContain(example.passage[language]);

        for (const href of [
          `/hexagrams/${example.primary}`,
          `/hexagrams/${example.relating}`,
          "/hexagrams",
          ...example.resources,
        ]) {
          expect(html).toContain(`href="${prefix}${href}"`);
        }
      });
    }

    it(`links to the ${locale} example with a native fragment anchor`, () => {
      const html = renderToStaticMarkup(<PublishedCastingGuideJump locale={locale} />);
      expect(html).toContain('href="#casting-guide"');
    });
  }
});
