import { describe, expect, it } from "vitest";
import {
  deepReadingRequestSchema,
  activeDeepReadingContextSnapshotSchema,
  readingReportSchema,
  readingReportSchemaForLocale,
  validateDeepReadingLanguage,
  deepReadingContextSnapshotSchema,
  validateDeepReadingEvidence,
  type DeepReadingKnowledgeBundle,
  type DeepReadingContextSnapshot,
} from "./deep-reading-contract";
import {
  decryptDeepReadingContextSnapshot,
  encryptDeepReadingContextSnapshot,
} from "@/server/generation/deep-reading-snapshot";
import { calculateDeepReadingContextSnapshotHash } from "@/server/generation/integrity";

const knowledge: DeepReadingKnowledgeBundle = {
  version: "quickiching-knowledge-v1",
  primary: {
    number: 47,
    name: "Oppression",
    chineseName: "困",
    judgment: "困：亨，贞，大人吉，无咎。",
    image: "泽无水，困。君子以致命遂志。",
    interpretation: {
      coreTheme: "Constraints",
      coreMeaning: "A situation under pressure",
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
    caution: "Do not assume support is guaranteed",
    reflection: "What commitment has actually been made?",
    synthesisPhrase: "Check whether help has become concrete",
  }],
  relating: {
    number: 45,
    name: "Gathering Together",
    chineseName: "萃",
    judgment: "萃：亨。王假有庙。",
    image: "泽上于地，萃。",
    coreMeaning: "People or resources coming together",
    orientation: "Look for credible coordination",
  },
  structuralChange: "The changing second line moves the cast from 47 toward 45.",
  evidence: [
    { id: "primary.judgment", source: "king_wen_judgment", hexagramNumber: 47, content: "困：亨，贞，大人吉，无咎。" },
    { id: "primary.line.2", source: "king_wen_line", hexagramNumber: 47, linePosition: 2, content: "困于酒食，朱绂方来。" },
    { id: "relating.judgment", source: "relating_judgment", hexagramNumber: 45, content: "萃：亨。王假有庙。" },
  ],
};
const castScope = {
  primaryHexagramNumber: 47,
  relatingHexagramNumber: 45,
  movingLinePositions: [2],
  readingVariant: "standard" as const,
};

const snapshot: DeepReadingContextSnapshot = {
  schemaVersion: "deep-reading-context-v2",
  coreQuestionAtCast: "Should I ask my manager for a written timeline?",
  scene: "career",
  castMethod: "three_coin",
  methodVersion: "three-coin-v1",
  facts: {
    method: "three_coin",
    algorithmVersion: "three-coin-v1",
    classicMappingVersion: "king-wen-v1",
    lineValuesBottomUp: [7, 9, 8, 7, 8, 7] as const,
    primaryHexagramNumber: 47,
    movingLinePositions: [2],
    relatingHexagramNumber: 45,
    readingVariant: "standard",
  },
  snapshotAt: "2026-09-25T00:00:00.000Z",
  knowledgeVersion: "quickiching-knowledge-v1",
  risk: { status: "allowed", ruleVersion: "risk-v2", reasonCode: "none" },
  knowledge,
  locale: "en",
};

function report(references: Array<{ evidenceId: string; hexagramNumber?: number }>) {
  return {
    schemaVersion: "deep-reading-v3",
    readingVariant: "standard",
    directAnswer: "The cast points toward asking for clarity, while treating the response as something to verify rather than assume.",
    whyThisReading: "The stated delays resemble the pressure in the primary pattern; the changing line makes concrete support the question to check.",
    whatMattersMost: ["Seeking clarity while preserving a working relationship"],
    whatToDoNext: ["Ask for a concrete review date before deciding on a larger change."],
    uncertaintyAndBoundaries: "A low-risk next step is to ask what information would make Friday's review useful, then compare the reply with what happens.",
    interpretiveBasisReferences: references,
    disclaimer: "Use this as reflection, not as a substitute for your own judgment.",
  };
}

describe("Deep Reading input and evidence contract", () => {
  it("accepts only locale with an English default and rejects enrichment", () => {
    expect(deepReadingRequestSchema.parse({})).toEqual({ locale: "en" });
    expect(deepReadingRequestSchema.safeParse({ contextNotes: "extra facts" }).success).toBe(false);
    expect(deepReadingRequestSchema.safeParse({ locale: "fr" }).success).toBe(false);
  });
  it.each(["three_coin", "yarrow_stalk", "mei_hua_number_time", "manual"] as const)("seals active %s snapshots only", (method) => {
    const methodVersion = method === "three_coin"
      ? "three-coin-v1"
      : method === "yarrow_stalk"
        ? "yarrow-zhu-xi-digital-v2"
        : method === "mei_hua_number_time"
          ? "mei-hua-number-moment-classical-v1"
          : "manual-cast-v1";
    const current = {
      ...snapshot,
      castMethod: method,
      methodVersion,
      facts: { ...snapshot.facts, method, algorithmVersion: methodVersion },
    };
    expect(activeDeepReadingContextSnapshotSchema.safeParse(current).success).toBe(true);
    expect(activeDeepReadingContextSnapshotSchema.safeParse({ ...current, schemaVersion: "deep-reading-context-v1" }).success).toBe(false);
    expect(activeDeepReadingContextSnapshotSchema.safeParse({ ...current, context: { contextNotes: "retired" } }).success).toBe(false);
  });
  it("enforces the v3 sections and one to three practical items", () => {
    const candidate = report([{ evidenceId: "primary.judgment" }]);
    expect(readingReportSchema.safeParse(candidate).success).toBe(true);
    expect(readingReportSchema.safeParse({ ...candidate, whatToDoNext: [] }).success).toBe(false);
    expect(readingReportSchema.safeParse({ ...candidate, whatMattersMost: Array(4).fill(candidate.whatMattersMost[0]) }).success).toBe(false);
  });
  it("accepts natural short Chinese questions while rejecting overly short inputs", () => {
    for (const validZh of ["我该换工作吗？", "今年财运如何？", "能成吗", "能成"]) {
      expect(
        deepReadingContextSnapshotSchema.safeParse({ ...snapshot, coreQuestionAtCast: validZh }).success,
        validZh,
      ).toBe(true);
    }
    expect(deepReadingContextSnapshotSchema.safeParse({ ...snapshot, coreQuestionAtCast: "吗？" }).success).toBe(false);
    expect(deepReadingContextSnapshotSchema.safeParse({ ...snapshot, coreQuestionAtCast: "Should?" }).success).toBe(false);
    expect(deepReadingContextSnapshotSchema.safeParse(snapshot).success).toBe(true);
  });

  it("accepts concise Chinese reports while preserving strict 80/20 thresholds for English reports", () => {
    const conciseZh = {
      schemaVersion: "deep-reading-v3",
      readingVariant: "standard",
      directAnswer: "当前阶段更适合先稳住现有节奏，再结合可核实的外部条件逐步推进，不宜急于做不可逆决定。",
      whyThisReading: "本卦提示当下资源受限但守正可通，九二动爻显示关键支持正在靠近，需待条件落地再行动。",
      whatMattersMost: ["确认外部机会是否已有清晰且可兑现的书面承诺。"],
      whatToDoNext: ["先列出现阶段最核心的两项诉求，再安排一次低风险沟通。"],
      uncertaintyAndBoundaries: "卦象仅反映当前处境的节奏与张力，无法替代你对实际录用条件、家庭开支与财务储备的客观核实。",
      interpretiveBasisReferences: [{ evidenceId: "primary.judgment" }],
      disclaimer: "本解读仅供个人反思参考，不构成确定性预测。",
    };
    expect(readingReportSchema.safeParse(conciseZh).success).toBe(true);
    expect(readingReportSchemaForLocale("zh-Hans").safeParse(conciseZh).success).toBe(true);
    expect(readingReportSchema.safeParse({ ...conciseZh, directAnswer: "太短了" }).success).toBe(false);
    expect(readingReportSchema.safeParse({ ...conciseZh, disclaimer: "太短" }).success).toBe(false);

    // English paid reports MUST retain the original 80-char prose and 20-char item/disclaimer minimums.
    const validEn = report([{ evidenceId: "primary.judgment" }]);
    const shortEnDirectAnswer = "Wait until written terms arrive before changing jobs."; // 53 chars (< 80)
    const shortEnItem = "Verify offer."; // 13 chars (< 20)
    const shortEnDisclaimer = "Reflective only."; // 16 chars (< 20)
    expect(readingReportSchemaForLocale("en").safeParse(validEn).success).toBe(true);
    expect(readingReportSchemaForLocale("en").safeParse({ ...validEn, directAnswer: shortEnDirectAnswer }).success).toBe(false);
    expect(readingReportSchemaForLocale("en").safeParse({ ...validEn, whatMattersMost: [shortEnItem] }).success).toBe(false);
    expect(readingReportSchemaForLocale("en").safeParse({ ...validEn, disclaimer: shortEnDisclaimer }).success).toBe(false);
    expect(readingReportSchema.safeParse({ ...validEn, directAnswer: shortEnDirectAnswer }).success).toBe(false);
    expect(readingReportSchema.safeParse({ ...validEn, whatMattersMost: [shortEnItem] }).success).toBe(false);
    expect(readingReportSchema.safeParse({ ...validEn, disclaimer: shortEnDisclaimer }).success).toBe(false);
  });

  it("enforces deterministic locale language consistency while permitting proper nouns and standard acronyms", () => {
    const validZh = {
      schemaVersion: "deep-reading-v3" as const,
      readingVariant: "standard" as const,
      directAnswer: "在推进 SaaS 平台的 GDPR 合规与 OpenAI API 集成前，建议先做小范围灰度验证，确认核心流程和团队分工稳定后再逐步扩大。",
      whyThisReading: "本卦困提示当下存在现实约束，九二动爻显示关键协作支持正在靠近；结合 AWS 成本与 Q2 的 OKR 节奏，先核实外部条件比盲目扩张更稳妥。",
      whatMattersMost: [
        "核实新岗位或项目的 KPI、职责边界以及实际资源支持是否清晰。",
        "结合 Quick I Ching 卦象提醒，把探索机会与做出不可逆承诺分开。",
      ],
      whatToDoNext: [
        "本周与业务负责人及 VP 对齐一次核心里程碑，确认书面 Offer 或灰度验收标准。",
        "挑选一个低风险模块测试 API 稳定性，并记录真实用户反馈与错误率。",
      ],
      uncertaintyAndBoundaries: "卦象仅提供判断节奏的参考，不能替代对真实财务预算、法律合规与团队承载力的核实，关键推进仍以可观察数据为准。",
      interpretiveBasisReferences: [{ evidenceId: "primary.judgment" }],
      disclaimer: "本解读基于 Quick I Ching 卦象生成，仅供个人思考参考，不构成专业建议。",
    };
    expect(readingReportSchemaForLocale("zh-Hans").safeParse(validZh).success).toBe(true);
    expect(validateDeepReadingLanguage(validZh, "zh-Hans")).toEqual({ valid: true, invalidFields: [] });
    expect(validateDeepReadingEvidence(validZh, knowledge, { ...castScope, locale: "zh-Hans" }))
      .toEqual({ valid: true, invalidEvidenceIds: [] });

    const validEn = report([{ evidenceId: "primary.judgment" }]);
    expect(readingReportSchemaForLocale("en").safeParse(validEn).success).toBe(true);
    expect(validateDeepReadingLanguage(validEn, "en")).toEqual({ valid: true, invalidFields: [] });
    expect(validateDeepReadingEvidence(validEn, knowledge, { ...castScope, locale: "en" }))
      .toEqual({ valid: true, invalidEvidenceIds: [] });

    // Pure wrong language: English report submitted for zh-Hans, and Chinese report submitted for en.
    expect(readingReportSchemaForLocale("zh-Hans").safeParse(validEn).success).toBe(false);
    expect(validateDeepReadingLanguage(validEn, "zh-Hans").invalidFields).toEqual([
      "directAnswer",
      "whyThisReading",
      "whatMattersMost.0",
      "whatToDoNext.0",
      "uncertaintyAndBoundaries",
      "disclaimer",
    ]);
    expect(validateDeepReadingEvidence(validEn, knowledge, { ...castScope, locale: "zh-Hans" }))
      .toEqual({ valid: false, invalidEvidenceIds: ["LANGUAGE_MISMATCH"] });

    expect(readingReportSchemaForLocale("en").safeParse(validZh).success).toBe(false);
    const longZhForEnTest = {
      ...validZh,
      directAnswer: `${validZh.directAnswer}${validZh.directAnswer}`,
      whyThisReading: `${validZh.whyThisReading}${validZh.whyThisReading}`,
      uncertaintyAndBoundaries: `${validZh.uncertaintyAndBoundaries}${validZh.uncertaintyAndBoundaries}`,
    };
    expect(readingReportSchemaForLocale("en").safeParse(longZhForEnTest).success).toBe(false);
    expect(validateDeepReadingEvidence(longZhForEnTest, knowledge, { ...castScope, locale: "en" }))
      .toEqual({ valid: false, invalidEvidenceIds: ["LANGUAGE_MISMATCH"] });

    // Single-character CJK prefix must NOT pass zh-Hans validation.
    const singleHanBypass = {
      ...validZh,
      directAnswer: "乾：You should actively explore external roles without coupling exploration to an immediate resignation decision.",
    };
    expect(readingReportSchemaForLocale("zh-Hans").safeParse(singleHanBypass).success).toBe(false);
    expect(validateDeepReadingLanguage(singleHanBypass, "zh-Hans")).toEqual({
      valid: false,
      invalidFields: ["directAnswer"],
    });

    // Mixed English prose sentence inside an otherwise Chinese field must fail.
    const mixedEnglishProseInZh = {
      ...validZh,
      whyThisReading: "本卦提示当前资源受限，宜先核实条件再推进。Meanwhile, you should ask your manager for a written timeline and headcount before signing anything.",
    };
    expect(readingReportSchemaForLocale("zh-Hans").safeParse(mixedEnglishProseInZh).success).toBe(false);
    expect(validateDeepReadingLanguage(mixedEnglishProseInZh, "zh-Hans")).toEqual({
      valid: false,
      invalidFields: ["whyThisReading"],
    });

    // Partial field language mismatch: single list item or disclaimer in wrong language.
    const zhWithEnListItem = {
      ...validZh,
      whatToDoNext: [
        validZh.whatToDoNext[0],
        "Ask the hiring manager for a written offer before resigning.",
      ],
    };
    expect(readingReportSchemaForLocale("zh-Hans").safeParse(zhWithEnListItem).success).toBe(false);
    expect(validateDeepReadingLanguage(zhWithEnListItem, "zh-Hans")).toEqual({
      valid: false,
      invalidFields: ["whatToDoNext.1"],
    });

    const zhWithEnDisclaimer = {
      ...validZh,
      disclaimer: "Use this reading as reflective guidance rather than professional advice.",
    };
    expect(readingReportSchemaForLocale("zh-Hans").safeParse(zhWithEnDisclaimer).success).toBe(false);
    expect(validateDeepReadingLanguage(zhWithEnDisclaimer, "zh-Hans")).toEqual({
      valid: false,
      invalidFields: ["disclaimer"],
    });

    // Partial Chinese prose inside English report must fail.
    const enWithZhItem = {
      ...validEn,
      whatMattersMost: ["确认对方是否已经给出明确的书面承诺与时间节点。"],
    };
    expect(readingReportSchemaForLocale("en").safeParse(enWithZhItem).success).toBe(false);
    expect(validateDeepReadingLanguage(enWithZhItem, "en")).toEqual({
      valid: false,
      invalidFields: ["whatMattersMost.0"],
    });

    const enWithMixedZhSentence = {
      ...validEn,
      uncertaintyAndBoundaries: "The cast offers a lens for reflection rather than certainty. 请先结合实际财务与书面条款再做最终决定。",
    };
    expect(readingReportSchemaForLocale("en").safeParse(enWithMixedZhSentence).success).toBe(false);
    expect(validateDeepReadingLanguage(enWithMixedZhSentence, "en")).toEqual({
      valid: false,
      invalidFields: ["uncertaintyAndBoundaries"],
    });
  });

  it("supports king_wen_use_line evidence without a line position", () => {
    const withUseLine: DeepReadingKnowledgeBundle = {
      ...knowledge,
      evidence: [
        ...knowledge.evidence,
        { id: "primary.use_line", source: "king_wen_use_line", hexagramNumber: 1, content: "用九：见群龙无首，吉。" },
      ],
    };
    expect(activeDeepReadingContextSnapshotSchema.safeParse({ ...snapshot, knowledge: withUseLine }).success).toBe(true);
    const invalidUseLine = {
      ...knowledge,
      evidence: [
        { id: "primary.use_line", source: "king_wen_use_line", hexagramNumber: 1, linePosition: 1, content: "用九：见群龙无首，吉。" },
      ],
    };
    expect(activeDeepReadingContextSnapshotSchema.safeParse({ ...snapshot, knowledge: invalidUseLine }).success).toBe(false);
  });

  it("accepts references only when they exist in the cast-scoped knowledge bundle", () => {
    expect(validateDeepReadingEvidence(report([{ evidenceId: "primary.line.2" }]), knowledge, castScope))
      .toEqual({ valid: true, invalidEvidenceIds: [] });
    expect(validateDeepReadingEvidence(report([{ evidenceId: "primary.line.6" }]), knowledge, castScope))
      .toEqual({ valid: false, invalidEvidenceIds: ["primary.line.6"] });
  });

  it("fails closed when a report omits all evidence references", () => {
    expect(validateDeepReadingEvidence(report([]), knowledge, castScope))
      .toEqual({ valid: false, invalidEvidenceIds: ["EVIDENCE_REQUIRED"] });
    expect(validateDeepReadingEvidence({ ...report([]), interpretiveBasisReferences: undefined }, knowledge, castScope))
      .toEqual({ valid: false, invalidEvidenceIds: ["EVIDENCE_REQUIRED"] });
  });

  it("rejects a variant label that does not describe the deterministic cast", () => {
    expect(validateDeepReadingEvidence({
      ...report([{ evidenceId: "primary.line.2" }]),
      readingVariant: "still_hexagram",
    }, knowledge, castScope)).toEqual({ valid: false, invalidEvidenceIds: ["READING_VARIANT_MISMATCH"] });
  });

  it("never permits evidence from an unrelated hexagram or an inactive line", () => {
    const wrongHexagram: DeepReadingKnowledgeBundle = {
      ...knowledge,
      evidence: [{ id: "primary.judgment", source: "king_wen_judgment", hexagramNumber: 1, content: "乾：元亨利贞。" }],
    };
    expect(validateDeepReadingEvidence(report([{ evidenceId: "primary.judgment" }]), wrongHexagram, castScope))
      .toEqual({ valid: false, invalidEvidenceIds: ["primary.judgment"] });
  });

  it("encrypts the immutable context snapshot and gives retries a stable keyed hash", () => {
    const env = {
      QUESTION_ENCRYPTION_KEYS: "v1:context-key-material",
      RESULT_INTEGRITY_KEYS: "v2:integrity-key-material",
    };
    const encrypted = encryptDeepReadingContextSnapshot("cast-1", snapshot, env);
    expect(encrypted.ciphertext).not.toContain(snapshot.coreQuestionAtCast);
    expect(decryptDeepReadingContextSnapshot("cast-1", encrypted, env)).toEqual(snapshot);
    expect(calculateDeepReadingContextSnapshotHash(snapshot, env))
      .toBe(calculateDeepReadingContextSnapshotHash(snapshot, env));
    expect(calculateDeepReadingContextSnapshotHash({
      ...snapshot,
      coreQuestionAtCast: "Should I wait for the existing review instead?",
    }, env)).not.toBe(calculateDeepReadingContextSnapshotHash(snapshot, env));
  });
});
