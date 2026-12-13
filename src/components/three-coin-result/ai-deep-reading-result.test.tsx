import React from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: any) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("next/image", () => ({
  default: ({ src, alt, className }: any) => (
    <img src={src} alt={alt} className={className} />
  ),
}));

import { AiDeepReadingResult } from "./ai-deep-reading-result";
import { normalizeDeepReadingViewModel } from "@/domain/generation/deep-reading-view-model";

describe("AiDeepReadingResult presentation", () => {
  it("renders Chinese report with readable evidence labels, visible disclaimer, WebP assets, and no duplicate actionSignals", () => {
    const model = normalizeDeepReadingViewModel({
      schemaVersion: "deep-reading-v3",
      readingVariant: "standard",
      directAnswer: "当前阶段更适合先稳步核实外部条件，再决定是否推进岗位转换。把节奏放稳能减少误判。",
      whyThisReading: "第一，本卦提示当下仍有现实限制。第二，动爻指向关键支持正在靠近。第三，之卦显示资源需要逐步汇聚。第四，切忌在条件不明前仓促表态。",
      whatMattersMost: [
        "确认新机会是否已有明确书面条件与职责范围。",
        "评估当前团队是否还存在可争取的调整空间。",
      ],
      whatToDoNext: [
        "先列出现阶段最在意的 3 项核心诉求并排序。",
        "安排一次低风险沟通以确认内部调整可能性。",
      ],
      uncertaintyAndBoundaries: "卦象无法替代你对实际录用条款与财务储备的核实，所有关键判断仍应以可观察事实为准。",
      interpretiveBasisReferences: [
        { evidenceId: "primary.judgment" },
        { evidenceId: "primary.line.2.classical" },
        { evidenceId: "relating.judgment" },
      ],
      disclaimer: "本解读仅用于结合卦象的个人反思与参考，不构成确定性预测或专业建议。",
    });
    expect(model).not.toBeNull();

    const html = renderToStaticMarkup(
      <AiDeepReadingResult
        model={model!}
        question="我该换工作吗？"
        createdAt="2026-10-25T08:00:00.000Z"
        locale="zh-Hans"
        freeHref="/zh/readings/result?session=cast-1"
      />,
    );

    // Core & 4 why sentences preserved
    expect(html).toContain("当前阶段更适合先稳步核实外部条件");
    expect(html).toContain("第四，切忌在条件不明前仓促表态。");

    // No duplicate rendering of whatMattersMost in timing actionSignals, and v3 semantic headings replace v2 headings
    expect(html).toContain("最值得关注的要点");
    expect(html).toContain("基于本次卦象整理的核心关注点。");
    expect(html).toContain("解读边界与待观察条件");
    expect(html).toContain("卦象所能提示的范围，以及仍需现实核实的未知因素。");
    expect(html).not.toContain("这件事可能带来什么变化");
    expect(html).not.toContain("什么情况下值得行动");
    expect(html).not.toContain("值得行动的信号：");
    expect(html).not.toContain("更适合继续观察的信号：");
    expect(html).toContain("卦象无法替代你对实际录用条款与财务储备的核实");

    // Human-readable evidence references rendered
    expect(html).toContain("data-deep-reading-evidence");
    expect(html).toContain("易经解读依据");
    expect(html).toContain("本卦卦辞");
    expect(html).toContain("第 2 动爻爻辞");
    expect(html).toContain("之卦卦辞");

    // Disclaimer is visible (not visuallyHidden)
    expect(html).toContain("data-deep-reading-disclaimer");
    expect(html).toContain("本解读仅用于结合卦象的个人反思与参考");
    expect(html).not.toMatch(/visuallyHidden[^>]*data-deep-reading-disclaimer/);

    // Uses optimized runtime WebP assets
    expect(html).toContain("/ai-deep-reading/runtime/reason-lantern-landscape.webp");
    expect(html).toContain("/ai-deep-reading/runtime/change-river-landscape.webp");
    expect(html).toContain("/ai-deep-reading/runtime/timing-plum-landscape.webp");
    expect(html).toContain("/ai-deep-reading/runtime/next-step-stairs-landscape.webp");
    expect(html).not.toContain(".png");
  });

  it("renders English v3 report with v3 semantic section titles and no misleading observeSignals subheading", () => {
    const model = normalizeDeepReadingViewModel({
      schemaVersion: "deep-reading-v3",
      readingVariant: "standard",
      directAnswer: "Proceed conditionally by verifying concrete written terms before committing to a major role change.",
      whyThisReading: "Hexagram 47 highlights real constraints while moving line 2 points to incoming support that still needs verification.",
      whatMattersMost: [
        "Verify whether decision-making authority matches your actual responsibilities.",
      ],
      whatToDoNext: [
        "Ask for a written summary of initial milestones before making a final decision.",
      ],
      uncertaintyAndBoundaries: "This cast frames what to examine and cannot verify your actual authority, team resources, or approval process.",
      interpretiveBasisReferences: [{ evidenceId: "primary.judgment" }],
      disclaimer: "Use this reading as reflective guidance rather than a certain prediction or professional advice.",
    });
    expect(model).not.toBeNull();

    const html = renderToStaticMarkup(
      <AiDeepReadingResult
        model={model!}
        question="Should I accept a lateral transfer?"
        createdAt="2026-10-25T08:00:00.000Z"
        locale="en"
        freeHref="/readings/result?session=cast-en-v3"
      />,
    );

    expect(html).toContain("What Matters Most");
    expect(html).toContain("The key priorities grounded in this cast.");
    expect(html).toContain("Boundaries &amp; What Remains Uncertain");
    expect(html).toContain("What this cast can frame and what still depends on real-world verification.");
    expect(html).not.toContain("What This Change Can Bring");
    expect(html).not.toContain("When It’s Worth Taking Action");
    expect(html).not.toContain("More suitable to keep observing if:");
    expect(html).not.toContain("Signals that it’s worth taking action:");
    expect(html).toContain("This cast frames what to examine and cannot verify your actual authority");
  });

  it("preserves original v2 section titles and dual signal subheadings for historical deep-reading-v2 reports", () => {
    const v2Model = {
      schemaVersion: "ai-deep-reading-view-v1" as const,
      sourceSchemaVersion: "deep-reading-v2" as const,
      coreLead: "Keep the next move reversible while you verify concrete commitments.",
      coreDetail: "",
      whyItems: ["The historical cast maps a tension between speed and dependability."],
      changeItems: ["Check dependable support before committing to a larger change."],
      actionSignals: ["Advance only when written scope and support are confirmed."],
      observeSignals: [
        "Look for concrete commitments and observable follow-through.",
        "The reading cannot establish another person’s future choice.",
      ],
      nextSteps: ["Review one concrete signal before deciding."],
      disclaimer: "Use this report as reflective guidance, not a certain prediction.",
      evidenceIds: ["primary.judgment"],
    };

    const htmlEn = renderToStaticMarkup(
      <AiDeepReadingResult
        model={v2Model}
        question="Historical v2 question"
        createdAt="2026-10-25T08:00:00.000Z"
        locale="en"
        freeHref="/readings/result?session=cast-v2-en"
      />,
    );
    expect(htmlEn).toContain("What This Change Can Bring");
    expect(htmlEn).toContain("When It’s Worth Taking Action");
    expect(htmlEn).toContain("Signals that it’s worth taking action:");
    expect(htmlEn).toContain("More suitable to keep observing if:");
    expect(htmlEn).not.toContain("Boundaries &amp; What Remains Uncertain");

    const htmlZh = renderToStaticMarkup(
      <AiDeepReadingResult
        model={v2Model}
        question="历史 v2 问题"
        createdAt="2026-10-25T08:00:00.000Z"
        locale="zh-Hans"
        freeHref="/zh/readings/result?session=cast-v2-zh"
      />,
    );
    expect(htmlZh).toContain("这件事可能带来什么变化");
    expect(htmlZh).toContain("什么情况下值得行动");
    expect(htmlZh).toContain("值得行动的信号：");
    expect(htmlZh).toContain("更适合继续观察的信号：");
    expect(htmlZh).not.toContain("解读边界与待观察条件");
  });

  it("uses adaptive scroll sizing without truncation on desktop and unified gold-bordered card on mobile in CSS", () => {
    const css = readFileSync(new URL("./ai-deep-reading-result.module.css", import.meta.url), "utf8");
    expect(css).toContain('url("/ai-deep-reading/runtime/hero-background.webp")');
    expect(css).toContain('url("/ai-deep-reading/runtime/question-panel.webp")');
    expect(css).toContain('url("/ai-deep-reading/runtime/core-answer-scroll.webp")');
    expect(css).toContain('url("/ai-deep-reading/runtime/footer-night-background.webp")');
    expect(css).not.toContain(".png");
    expect(css).toMatch(/\.questionPanel\s*\{[^}]*min-height:\s*clamp\(170px/s);
    expect(css).toMatch(/\.coreAnswer\s*\{[^}]*min-height:\s*clamp\(360px[^}]*background-size:\s*100%\s+100%/s);
    expect(css).not.toMatch(/\.core(?:Answer|Copy|Lead|Detail)\s*\{[^}]*(?:-webkit-line-clamp|overflow:\s*hidden|text-overflow:\s*ellipsis)/s);
    expect(css).toMatch(/@media\s*\(max-width:\s*800px\)\s*\{[\s\S]*\.coreAnswer\s*\{[^}]*min-height:\s*0;[^}]*border:\s*2px solid #d8a33d;[^}]*border-radius:\s*24px;/s);
  });
});
