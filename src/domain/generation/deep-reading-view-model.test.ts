import { describe, expect, it } from "vitest";
import {
  normalizeDeepReadingViewModel,
  splitReadableSentences,
} from "./deep-reading-view-model";
import type { DeepReadingContextSnapshot } from "./deep-reading-contract";

const chineseSnapshot: DeepReadingContextSnapshot = {
  schemaVersion: "deep-reading-context-v2",
  coreQuestionAtCast: "我该换工作吗？",
  scene: "career",
  castMethod: "three_coin",
  methodVersion: "three-coin-v1",
  facts: {
    method: "three_coin",
    algorithmVersion: "three-coin-v1",
    classicMappingVersion: "king-wen-v1",
    lineValuesBottomUp: [7, 9, 8, 7, 8, 7],
    primaryHexagramNumber: 47,
    movingLinePositions: [2],
    relatingHexagramNumber: 45,
    readingVariant: "standard",
  },
  snapshotAt: "2026-10-25T08:00:00.000Z",
  knowledgeVersion: "quickiching-knowledge-v1",
  risk: { status: "allowed", ruleVersion: "risk-v3", reasonCode: "none" },
  locale: "zh-Hans",
  knowledge: {
    version: "quickiching-knowledge-v1",
    primary: {
      number: 47,
      name: "Oppression",
      chineseName: "困",
      judgment: "困：亨，贞，大人吉，无咎。",
      image: "泽无水，困。君子以致命遂志。",
      interpretation: {
        coreTheme: "ENGLISH_CORE_THEME_SHOULD_NOT_LEAK",
        coreMeaning: "ENGLISH_CORE_MEANING_SHOULD_NOT_LEAK",
        strength: "Persistence",
        challenge: "Limited resources",
        orientation: "Work within real limits",
        structureInterpretation: "Water below the lake",
        transitionTheme: "Pressure changing the structure",
        stabilityTheme: "Recognize what remains available",
      },
    },
    changingLines: [{
      position: 2,
      lineValue: 9,
      classicalText: "困于酒食，朱绂方来。",
      theme: "Help arrives",
      meaning: "Support may be near",
      changeDynamic: "Wait for reliable evidence",
      caution: "ENGLISH_LINE_CAUTION_SHOULD_NOT_LEAK",
      reflection: "What commitment has actually been made?",
      synthesisPhrase: "Check whether help has become concrete",
    }],
    relating: {
      number: 45,
      name: "Gathering Together",
      chineseName: "萃",
      judgment: "萃：亨。王假有庙。",
      image: "泽上于地，萃。",
      coreMeaning: "ENGLISH_RELATING_MEANING_SHOULD_NOT_LEAK",
      orientation: "Look for credible coordination",
    },
    structuralChange: "ENGLISH_STRUCTURAL_CHANGE_SHOULD_NOT_LEAK",
    evidence: [
      { id: "primary.judgment", source: "king_wen_judgment", hexagramNumber: 47, content: "困：亨，贞，大人吉，无咎。" },
      { id: "primary.line.2.classical", source: "king_wen_line", hexagramNumber: 47, linePosition: 2, content: "困于酒食，朱绂方来。" },
      { id: "relating.judgment", source: "relating_judgment", hexagramNumber: 45, content: "萃：亨。王假有庙。" },
    ],
  },
};

describe("normalizeDeepReadingViewModel", () => {
  it("normalizes current v3 reports without duplicating whatMattersMost", () => {
    const model = normalizeDeepReadingViewModel({
      schemaVersion: "deep-reading-v3",
      readingVariant: "standard",
      directAnswer: "This is the direct answer with enough detail to satisfy the current report contract and explain the immediate direction clearly.",
      whyThisReading: "This reading points to a focused transition because the active pattern emphasizes deliberate movement and evidence.",
      whatMattersMost: ["Keep the next move reversible while you gather concrete evidence from the situation."],
      whatToDoNext: ["Choose one small action that tests the direction and review the result before committing further."],
      uncertaintyAndBoundaries: "The reading cannot establish another person’s future choice, so observable follow-through remains the boundary.",
      interpretiveBasisReferences: [{ evidenceId: "primary.judgment" }],
      disclaimer: "Use this reading as reflective guidance rather than a certain prediction or professional advice.",
    });
    expect(model?.schemaVersion).toBe("ai-deep-reading-view-v1");
    expect(model?.coreLead).toContain("direct answer");
    expect(model?.changeItems).toEqual([
      "Keep the next move reversible while you gather concrete evidence from the situation.",
    ]);
    expect(model?.actionSignals).toEqual([]);
    expect(model?.observeSignals).toEqual([
      "The reading cannot establish another person’s future choice, so observable follow-through remains the boundary.",
    ]);
    expect(model?.nextSteps).toHaveLength(1);
    expect(model?.evidenceIds).toEqual(["primary.judgment"]);
    expect(model?.evidenceReferences).toEqual([
      {
        evidenceId: "primary.judgment",
        labelEn: "Primary Judgment",
        labelZh: "本卦卦辞",
      },
    ]);
  });

  it("keeps Chinese reports 100% free of English knowledge-bundle leakage, preserves all sentences, and formats evidence labels", () => {
    const report = {
      schemaVersion: "deep-reading-v3",
      readingVariant: "standard",
      directAnswer: "目前不宜立刻仓促辞职，更适合先核实外部机会与内部空间。若新岗位有明确落地条件，再顺势推进转换会更稳妥。",
      whyThisReading: "第一，本卦为困卦，提示当下资源或空间受限。第二，九二动爻显示外部支持正在靠近但尚未完全兑现。第三，之卦为萃卦，强调资源与人脉的聚合。第四，综合来看，先稳住现有节奏再对接可靠机会最为有利。",
      whatMattersMost: [
        "区分当下疲惫感与长期结构性瓶颈，避免冲动做不可逆决定。",
        "确认新机会是否具备清晰职责、可兑现承诺与可靠协作对象。",
      ],
      whatToDoNext: [
        "本周先梳理当前岗位最核心的 2 项卡点，并与关键负责人沟通一次。",
        "在不辞职的前提下，接触 1 到 2 个外部机会以获取真实市场反馈。",
      ],
      uncertaintyAndBoundaries: "卦象仅反映当前处境的张力与节奏，无法替代你对薪资、家庭开支与真实录用条件的核实。若外部尚未给出书面条件，仍应以观察为主。",
      interpretiveBasisReferences: [
        { evidenceId: "primary.judgment" },
        { evidenceId: "primary.line.2.classical" },
        { evidenceId: "relating.judgment" },
      ],
      disclaimer: "本解读仅用于结合卦象的个人思考与参考，不构成确定性预测或职业财务专业建议。",
    };

    const model = normalizeDeepReadingViewModel(report, chineseSnapshot);
    expect(model).not.toBeNull();
    const serialized = JSON.stringify(model);
    expect(serialized).not.toContain("ENGLISH_STRUCTURAL_CHANGE_SHOULD_NOT_LEAK");
    expect(serialized).not.toContain("ENGLISH_RELATING_MEANING_SHOULD_NOT_LEAK");
    expect(serialized).not.toContain("ENGLISH_LINE_CAUTION_SHOULD_NOT_LEAK");
    expect(serialized).not.toContain("ENGLISH_CORE_THEME_SHOULD_NOT_LEAK");

    // All 4 Chinese sentences in whyThisReading are preserved (not truncated to 3)
    expect(model?.whyItems).toHaveLength(4);
    expect(model?.whyItems[3]).toContain("最为有利");

    // No duplication between changeItems and actionSignals
    expect(model?.changeItems).toEqual(report.whatMattersMost);
    expect(model?.actionSignals).toEqual([]);

    // Full uncertaintyAndBoundaries preserved in observeSignals
    expect(model?.observeSignals.join("")).toContain("无法替代你对薪资");
    expect(model?.observeSignals.join("")).toContain("仍应以观察为主");

    // Human-readable evidence labels
    expect(model?.evidenceIds).toEqual([
      "primary.judgment",
      "primary.line.2.classical",
      "relating.judgment",
    ]);
    expect(model?.evidenceReferences).toEqual([
      { evidenceId: "primary.judgment", labelEn: "Primary Judgment (Oppression)", labelZh: "本卦卦辞（困卦）" },
      { evidenceId: "primary.line.2.classical", labelEn: "Changing Line 2 Classical Text", labelZh: "第 2 动爻爻辞" },
      { evidenceId: "relating.judgment", labelEn: "Relating Judgment (Gathering Together)", labelZh: "之卦卦辞（萃卦）" },
    ]);
  });

  it("does not shatter sentences on e.g., i.e., numbered lists, or decimals", () => {
    const text = "1. Focus on concrete facts (e.g. timelines, written scope). 2. Check the boundary, i.e. whether version 2.5 is ready. 3. Confirm with Dr. Lin before committing. 4. Keep a reversible fallback.";
    const sentences = splitReadableSentences(text);
    expect(sentences).toEqual([
      "1. Focus on concrete facts (e.g. timelines, written scope).",
      "2. Check the boundary, i.e. whether version 2.5 is ready.",
      "3. Confirm with Dr. Lin before committing.",
      "4. Keep a reversible fallback.",
    ]);
  });

  it("formats Use of Nine and Use of Six evidence references", () => {
    const qianAllMoving: DeepReadingContextSnapshot = {
      ...chineseSnapshot,
      facts: {
        ...chineseSnapshot.facts,
        lineValuesBottomUp: [9, 9, 9, 9, 9, 9],
        primaryHexagramNumber: 1,
        movingLinePositions: [1, 2, 3, 4, 5, 6],
        relatingHexagramNumber: 2,
        readingVariant: "all_lines_moving",
      },
      knowledge: {
        ...chineseSnapshot.knowledge,
        primary: { ...chineseSnapshot.knowledge.primary, number: 1, name: "The Creative", chineseName: "乾" },
        evidence: [
          { id: "primary.use_line", source: "king_wen_use_line", hexagramNumber: 1, content: "用九：见群龙无首，吉。" },
        ],
      },
    };
    const model = normalizeDeepReadingViewModel({
      schemaVersion: "deep-reading-v3",
      readingVariant: "all_lines_moving",
      directAnswer: "六爻全动显示整体局面正在经历彻底转换，当前最关键的是放下强硬主导的执念，以协同共治的姿态顺势推进。",
      whyThisReading: "乾卦用九提示见群龙无首吉，强调协作而非单打独斗，同时六爻全变会带来更高的动态不确定性。",
      whatMattersMost: ["避免强行主导全局，先明确各方协作边界。"],
      whatToDoNext: ["先观察关键合作方的主动配合程度，再决定投入节奏。"],
      uncertaintyAndBoundaries: "六爻皆变本身意味变量众多且节奏偏快，当前判断仅代表当下趋势与思考框架，仍需结合后续实际进展再校验。",
      interpretiveBasisReferences: [{ evidenceId: "primary.use_line" }],
      disclaimer: "本解读仅用于结合卦象的个人思考与参考，不构成确定性预测。",
    }, qianAllMoving);

    expect(model?.evidenceReferences).toEqual([
      {
        evidenceId: "primary.use_line",
        labelEn: "Use of Nine (All Lines Moving)",
        labelZh: "乾卦用九（六爻全动）",
      },
    ]);
  });

  it("rejects unknown report schemas instead of falling back to a second UI", () => {
    expect(normalizeDeepReadingViewModel({ schemaVersion: "unknown-v9" })).toBeNull();
  });
});
