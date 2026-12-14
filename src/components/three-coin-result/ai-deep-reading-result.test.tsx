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

import { AiDeepReadingResult, shouldUseExpandedCoreAnswerLayout } from "./ai-deep-reading-result";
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
    expect(css).toMatch(/\.coreAnswerExpanded\s*\{[^}]*min-height:\s*0;[^}]*border:\s*2px solid #d8a33d;/s);
    expect(css).not.toMatch(/\.core(?:Answer|AnswerExpanded|Copy|Lead|Detail)\s*\{[^}]*(?:-webkit-line-clamp|overflow:\s*hidden|text-overflow:\s*ellipsis)/s);
    expect(css).toMatch(/@media\s*\(max-width:\s*800px\)\s*\{[\s\S]*\.coreAnswer\s*\{[^}]*min-height:\s*0;[^}]*border:\s*2px solid #d8a33d;[^}]*border-radius:\s*24px;/s);
  });

  it("keeps scroll layout for normal readings and switches to expanded parchment layout near the 2400-char directAnswer limit without truncating text", () => {
    expect(shouldUseExpandedCoreAnswerLayout(
      "卦象并不替你判定“必须留”或“必须走”，而是给出一个比例原则。",
      "先在现职内做具体而小的调整，同时以低强度方式接触外部机会。",
    )).toBe(false);
    expect(shouldUseExpandedCoreAnswerLayout(
      "Prioritize stabilizing the existing business as the foundation.",
      "Make current provision reliable and visible before expanding resources.",
    )).toBe(false);

    const longZh = Array.from({ length: 42 }, (_, idx) =>
      `第${idx + 1}条判断要点：卦象提示当前阶段宜守中稳进，先以低成本、可逆的方式核实核心前提，再依据两到四周内的真实反馈逐步调整。`,
    ).join("").slice(0, 2380);
    const longEn = Array.from({ length: 18 }, (_, idx) =>
      `Point ${idx + 1}: Prioritize stabilizing core operations before committing irreversible resources, while testing bounded new initiatives against explicit milestones. `,
    ).join("").trim().slice(0, 2380);
    expect(longZh.length).toBe(2380);
    expect(longEn.length).toBe(2380);
    expect(shouldUseExpandedCoreAnswerLayout(longZh.slice(0, 48), longZh.slice(48))).toBe(true);
    expect(shouldUseExpandedCoreAnswerLayout(longEn.slice(0, 95), longEn.slice(95))).toBe(true);

    const zhModel = normalizeDeepReadingViewModel({
      schemaVersion: "deep-reading-v3",
      readingVariant: "multiple_moving",
      directAnswer: longZh,
      whyThisReading: "本卦与多条动爻共同提示当前阶段宜循序推进、以现实证据验证核心前提，避免在信息不足时贸然作出不可逆的整体切换。",
      whatMattersMost: ["先核实最核心且最易验证的前提条件，明确哪些部分能够承受短期波动。"],
      whatToDoNext: ["列出三项可观察指标并在两到四周后复盘，依据记录调整下一步节奏。"],
      uncertaintyAndBoundaries: "卦象仅提供结构性的思考框架，无法核实你当前的真实合同、财务缓冲、外部市场条件或团队承载力，也不构成确定性预测。",
      interpretiveBasisReferences: [{ evidenceId: "primary.judgment" }],
      disclaimer: "本解读仅用于结合卦象的个人思考与参考，不构成确定性预测或医疗、法律、财务等专业建议。",
    });
    expect(zhModel).not.toBeNull();
    const htmlZh = renderToStaticMarkup(
      <AiDeepReadingResult
        model={zhModel!}
        question="测试超长中文回答"
        createdAt="2026-12-13T00:00:00.000Z"
        locale="zh-Hans"
        freeHref="/zh/readings/result?session=cast-long-zh"
      />,
    );
    expect(htmlZh).toContain('data-core-answer-layout="expanded"');
    expect(htmlZh).toContain(longZh.slice(-24));

    const enModel = normalizeDeepReadingViewModel({
      schemaVersion: "deep-reading-v3",
      readingVariant: "multiple_moving",
      directAnswer: longEn,
      whyThisReading: "The primary hexagram and active moving lines favor reinforcing operational reliability first while keeping any new initiative bounded by explicit milestones.",
      whatMattersMost: ["Make recurring core delivery work visible and shared before expanding scope."],
      whatToDoNext: ["Define a fixed budget and review cadence for the new-product pilot with clear stop criteria."],
      uncertaintyAndBoundaries: "This cast frames structural tradeoffs and cannot verify your actual runway, margins, market demand, or team capacity; verify operating data directly.",
      interpretiveBasisReferences: [{ evidenceId: "primary.judgment" }],
      disclaimer: "This reflection is for guidance only, not a prediction or a substitute for professional advice.",
    });
    expect(enModel).not.toBeNull();
    const htmlEn = renderToStaticMarkup(
      <AiDeepReadingResult
        model={enModel!}
        question="Test near-limit English answer"
        createdAt="2026-12-13T00:00:00.000Z"
        locale="en"
        freeHref="/readings/result?session=cast-long-en"
      />,
    );
    expect(htmlEn).toContain('data-core-answer-layout="expanded"');
    expect(htmlEn).toContain(longEn.slice(-24));
  });

  it("deterministically renders canonical cast facts (hexagram, trigrams, Great Image, line labels and texts) inside the basis panel when snapshot is present", async () => {
    const { buildDeepReadingKnowledgeBundle } = await import("@/server/generation/deep-reading-knowledge");
    const facts = {
      method: "three_coin" as const,
      algorithmVersion: "three-coin-v1",
      classicMappingVersion: "king-wen-v1",
      lineValuesBottomUp: [8, 8, 9, 9, 8, 8] as [8, 8, 9, 9, 8, 8],
      primaryHexagramNumber: 62,
      movingLinePositions: [3, 4],
      relatingHexagramNumber: 2,
      readingVariant: "multiple_moving" as const,
    };
    const knowledge = await buildDeepReadingKnowledgeBundle(facts);
    const snapshot = {
      schemaVersion: "deep-reading-context-v2" as const,
      coreQuestionAtCast: "我现在应该继续留在目前的公司，还是主动寻找新的职业机会？",
      scene: "career" as const,
      castMethod: "three_coin" as const,
      methodVersion: "three-coin-v1",
      facts,
      snapshotAt: "2026-12-14T00:00:00.000Z",
      knowledgeVersion: knowledge.version,
      risk: { status: "allowed" as const, ruleVersion: "risk-v1", reasonCode: "NONE" },
      knowledge,
      locale: "zh-Hans" as const,
    };
    const model = normalizeDeepReadingViewModel({
      schemaVersion: "deep-reading-v3",
      readingVariant: "multiple_moving",
      directAnswer: "此刻宜小不宜大，先在现职做低成本调整并以可撤回方式接触外部信息，再依据事实决定去留。",
      whyThisReading: "本卦小过与动爻九三、九四及变卦坤共同提示稳中求准，先防具体隐患并给局势留出观察和自然显形的空间。",
      whatMattersMost: ["分辨具体隐患与泛化不安，保留现实边界。"],
      whatToDoNext: ["列出可核实的现职问题并观察两周实际回应。"],
      uncertaintyAndBoundaries: "卦象仅提供结构性思考参考，无法替代对公司现状、外部机会与个人财务缓冲条件的现实核实，也不构成确定性预测。",
      interpretiveBasisReferences: [{ evidenceId: "primary.judgment" }, { evidenceId: "primary.line.3.classical" }],
      disclaimer: "本解读仅用于结合卦象的个人思考与参考，不构成专业建议。",
    }, snapshot);
    expect(model?.canonicalCastFacts?.primary.number).toBe(62);

    const htmlZh = renderToStaticMarkup(
      <AiDeepReadingResult
        model={model!}
        question={snapshot.coreQuestionAtCast}
        createdAt={snapshot.snapshotAt}
        locale="zh-Hans"
        freeHref="/zh/readings/result?session=cast-62"
      />,
    );
    expect(htmlZh).toContain("data-canonical-cast-facts");
    expect(htmlZh).toContain("雷山小过 · 上震雷下艮山");
    expect(htmlZh).toContain("山上有雷，小过");
    expect(htmlZh).toContain("九三：弗过防之");
    expect(htmlZh).toContain("九四：无咎，弗过遇之");
    expect(htmlZh).toContain("第 2 卦 · 坤");
  });
});
