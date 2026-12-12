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

    // No duplicate rendering of whatMattersMost in timing actionSignals
    expect(html).not.toContain("值得行动的信号：");
    expect(html).toContain("更适合继续观察的信号：");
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

  it("uses min-height on desktop questionPanel and coreAnswer and runtime WebP backgrounds in CSS", () => {
    const css = readFileSync(new URL("./ai-deep-reading-result.module.css", import.meta.url), "utf8");
    expect(css).toContain('url("/ai-deep-reading/runtime/hero-background.webp")');
    expect(css).toContain('url("/ai-deep-reading/runtime/question-panel.webp")');
    expect(css).toContain('url("/ai-deep-reading/runtime/core-answer-scroll.webp")');
    expect(css).toContain('url("/ai-deep-reading/runtime/footer-night-background.webp")');
    expect(css).not.toContain(".png");
    expect(css).toMatch(/\.questionPanel\s*\{[^}]*min-height:\s*clamp\(170px/s);
    expect(css).toMatch(/\.coreAnswer\s*\{[^}]*min-height:\s*clamp\(270px/s);
  });
});
