import { describe, expect, it } from "vitest";
import corpusFixture from "./__fixtures__/iching-fact-regression-corpus.json";
import { buildDeepReadingKnowledgeBundle } from "@/server/generation/deep-reading-knowledge";
import type { DeterministicFacts } from "./schemas";
import {
  buildCanonicalCastFacts,
  buildCanonicalFactRefs,
  formatFactCorrectionFeedback,
  resolveCanonicalFactRefs,
  validateDeepReadingIchingFacts,
  type DeepReadingProseFields,
} from "./iching-fact-guard";
import type { DeepReadingKnowledgeBundle } from "./deep-reading-contract";

const xiaoGuoFacts: DeterministicFacts = {
  method: "three_coin",
  algorithmVersion: "three-coin-v1",
  classicMappingVersion: "king-wen-v1",
  lineValuesBottomUp: [8, 8, 9, 9, 8, 8],
  primaryHexagramNumber: 62,
  movingLinePositions: [3, 4],
  relatingHexagramNumber: 2,
  readingVariant: "multiple_moving",
};

const stillQianFacts: DeterministicFacts = {
  method: "three_coin",
  algorithmVersion: "three-coin-v1",
  classicMappingVersion: "king-wen-v1",
  lineValuesBottomUp: [7, 7, 7, 7, 7, 7],
  primaryHexagramNumber: 1,
  movingLinePositions: [],
  relatingHexagramNumber: null,
  readingVariant: "still_hexagram",
};

const allMovingQianFacts: DeterministicFacts = {
  method: "three_coin",
  algorithmVersion: "three-coin-v1",
  classicMappingVersion: "king-wen-v1",
  lineValuesBottomUp: [9, 9, 9, 9, 9, 9],
  primaryHexagramNumber: 1,
  movingLinePositions: [1, 2, 3, 4, 5, 6],
  relatingHexagramNumber: 2,
  readingVariant: "all_lines_moving",
};

function makeZhReport(overrides: Partial<DeepReadingProseFields> = {}): DeepReadingProseFields {
  return {
    directAnswer: "当前阶段宜小不宜大，先在现职做低成本可验证的小调整，再依据事实决定去留。",
    whyThisReading: "本卦为第62卦小过，上震下艮，大象为「山上有雷，小过；君子以行过乎恭，丧过乎哀，用过乎俭。」动爻为九三与九四，之卦为第2卦坤。",
    whatMattersMost: ["分辨具体风险与泛化不安，保持“刚好够用”的分寸。"],
    whatToDoNext: ["先列出三项可核实的现职问题并观察两周回应。"],
    uncertaintyAndBoundaries: "卦象仅作为结构性思考参考，无法核实你当前的真实合同、薪资与市场环境。",
    disclaimer: "本解读仅用于结合卦象的个人思考与参考，不构成确定性预测或专业建议。",
    ...overrides,
  };
}

describe("I Ching deterministic fact guard & controlled [[fact:...]] references", () => {
  it("passes 100% of the archived 112-case reliability corpus plus real live Xiao Guo (62) and Sun (41) error controls (116/116, 0 FP, 0 FN)", () => {
    const knowledgeBundles = corpusFixture.knowledgeBundles as Record<string, DeepReadingKnowledgeBundle>;
    expect(corpusFixture.counts).toEqual({
      corpus: 112,
      liveControls: 2,
      originalControls: 2,
    });
    expect(corpusFixture.cases).toHaveLength(116);

    const failures: Array<{ id: string; expected: boolean; actual: boolean; violations: unknown }> = [];
    for (const item of corpusFixture.cases) {
      const knowledge = knowledgeBundles[item.knowledgeKey];
      expect(knowledge, `missing knowledge bundle ${item.knowledgeKey}`).toBeDefined();
      const result = validateDeepReadingIchingFacts(
        item.report as DeepReadingProseFields,
        item.facts as DeterministicFacts,
        knowledge,
        item.locale as "en" | "zh-Hans",
      );
      if (result.valid !== item.expectedFactConsistencyPass) {
        failures.push({
          id: item.id,
          expected: item.expectedFactConsistencyPass,
          actual: result.valid,
          violations: result.violations,
        });
      }
    }

    expect(failures).toEqual([]);
  });

  it("resolves controlled [[fact:...]] tokens verbatim from authoritative facts and rejects invalid or out-of-scope tokens", async () => {
    const knowledge = await buildDeepReadingKnowledgeBundle(xiaoGuoFacts);
    const refsZh = buildCanonicalFactRefs(xiaoGuoFacts, knowledge, "zh-Hans");
    expect(refsZh["primary.name"]).toBe("小过卦");
    expect(refsZh["primary.trigrams"]).toBe("上震（雷）下艮（山）");
    expect(refsZh["primary.image"]).toContain("山上有雷，小过");
    expect(refsZh["primary.line.3.label"]).toBe("九三");
    expect(refsZh["primary.line.4.label"]).toBe("九四");
    expect(refsZh["primary.line.2.label"]).toBeUndefined();
    expect(refsZh["relating.name"]).toBe("坤卦");

    const draft = makeZhReport({
      whyThisReading: "本卦为[[fact:primary.full_name]]（[[fact:primary.trigrams]]），大象云“[[fact:primary.image]]”。动爻落在[[fact:primary.line.3.label]]（“[[fact:primary.line.3.text]]”）与[[fact:primary.line.4.label]]，之卦为[[fact:relating.name]]。",
    });
    const resolved = resolveCanonicalFactRefs(draft, xiaoGuoFacts, knowledge, "zh-Hans");
    expect(resolved.valid).toBe(true);
    expect(resolved.resolvedCount).toBe(7);
    expect(resolved.resolved.whyThisReading).toContain("上震（雷）下艮（山）");
    expect(resolved.resolved.whyThisReading).toContain("山上有雷，小过");
    expect(resolved.resolved.whyThisReading).toContain("九三");
    expect(resolved.resolved.whyThisReading).toContain("弗过防之");
    expect(resolved.resolved.whyThisReading).not.toContain("[[fact:");

    // Forbidden out-of-scope line ref (line 2 is not moving) & unknown ref
    const invalidDraft = makeZhReport({
      whyThisReading: "动爻[[fact:primary.line.2.label]]与[[fact:nonexistent.token]]提示保持耐心。",
    });
    const invalidRes = resolveCanonicalFactRefs(invalidDraft, xiaoGuoFacts, knowledge, "zh-Hans");
    expect(invalidRes.valid).toBe(false);
    expect(invalidRes.violations.map((v) => v.code)).toEqual(["FORBIDDEN_FACT_REF_SCOPE", "UNKNOWN_FACT_REF"]);

    // Still hexagram forbidding relating.* token
    const stillKnowledge = await buildDeepReadingKnowledgeBundle(stillQianFacts);
    const stillBad = makeZhReport({
      whyThisReading: "本卦为[[fact:primary.name]]，之卦为[[fact:relating.name]]。",
    });
    const stillRes = resolveCanonicalFactRefs(stillBad, stillQianFacts, stillKnowledge, "zh-Hans");
    expect(stillRes.valid).toBe(false);
    expect(stillRes.violations[0]?.code).toBe("FORBIDDEN_FACT_REF_SCOPE");
  });

  it("distinguishes primary vs relating attribution without false positives, and catches attribution swaps", async () => {
    const knowledge = await buildDeepReadingKnowledgeBundle(xiaoGuoFacts);

    // Valid: primary is 小过 (上震下艮, 山上有雷), relating is 坤 (上坤下坤, 地势坤)
    const validAttribution = makeZhReport({
      whyThisReading: "本卦为小过，上震下艮，山上有雷。变卦为坤，上卦为坤，下卦为坤，地势坤，君子以厚德载物。",
    });
    expect(validateDeepReadingIchingFacts(validAttribution, xiaoGuoFacts, knowledge, "zh-Hans").valid).toBe(true);

    // Invalid: claiming primary has relating's trigrams/image
    const swappedAttribution = makeZhReport({
      whyThisReading: "本卦为小过，上坤下坤。变卦为坤，上震下艮。",
    });
    const swappedRes = validateDeepReadingIchingFacts(swappedAttribution, xiaoGuoFacts, knowledge, "zh-Hans");
    expect(swappedRes.valid).toBe(false);
    expect(swappedRes.violations.length).toBeGreaterThanOrEqual(2);
  });

  it("checks ALL six prose fields including disclaimer and never exempts factual errors echoed from user questions", async () => {
    const knowledge = await buildDeepReadingKnowledgeBundle(xiaoGuoFacts);

    // Error hidden inside disclaimer must still fail
    const badDisclaimer = makeZhReport({
      disclaimer: "本解读基于第62卦小过（山下有雷）的思考参考，不构成医疗、法律或财务建议。",
    });
    const disclaimerRes = validateDeepReadingIchingFacts(badDisclaimer, xiaoGuoFacts, knowledge, "zh-Hans");
    expect(disclaimerRes.valid).toBe(false);
    expect(disclaimerRes.violations.some((v) => v.field === "disclaimer" && v.code === "GREAT_IMAGE_MISMATCH")).toBe(true);

    // Error echoed in directAnswer is NEVER exempted even if a user asked about "山下有雷"
    const echoedError = makeZhReport({
      directAnswer: "结合你提到的山下有雷之象，此刻更宜先稳住现有工作并观察变化。",
    });
    const echoedRes = validateDeepReadingIchingFacts(echoedError, xiaoGuoFacts, knowledge, "zh-Hans");
    expect(echoedRes.valid).toBe(false);
    expect(echoedRes.violations.some((v) => v.field === "directAnswer")).toBe(true);
  });

  it("avoids false positives on valid negations, comparative clarifications, and ordinary quoted phrases", async () => {
    const knowledge = await buildDeepReadingKnowledgeBundle(xiaoGuoFacts);

    const nuancedZh = makeZhReport({
      directAnswer: "不必在“必须留”或“必须走”之间二选一；本卦并非山下有雷，也不是第27卦颐卦，而是山上有雷的小过之象。",
      whyThisReading: "本卦小过（上震下艮）强调“刚好够用”的分寸，不同于山雷颐的慎言语节饮食；动爻九三、九四提醒你“先防隐患、见好就收”，不必把一次“小调整”夸大为全面转向。",
      whatMattersMost: ["分辨“具体隐患”与“泛化焦虑”，不要把“稳妥”等同于停滞。"],
    });
    expect(validateDeepReadingIchingFacts(nuancedZh, xiaoGuoFacts, knowledge, "zh-Hans").valid).toBe(true);

    const nuancedEn: DeepReadingProseFields = {
      directAnswer: "Avoid an \"all-or-nothing\" switch; the cast is Small Exceeding (thunder above the mountain), not thunder below the mountain and unlike Hexagram 27.",
      whyThisReading: "Unlike Nourishment, the primary pattern here has upper trigram Thunder and lower trigram Mountain, pointing to \"manageable scale\" rather than a dramatic leap. Moving lines 3 and 4 frame careful boundary-setting before transforming toward The Receptive.",
      whatMattersMost: ["Separate \"specific risk\" from generalized worry before acting."],
      whatToDoNext: ["Test one \"low-risk\" adjustment at work over the next two weeks."],
      uncertaintyAndBoundaries: "This cast is not a forecast and cannot verify your actual runway or job market.",
      disclaimer: "This reflection is for guidance only, not professional advice.",
    };
    expect(validateDeepReadingIchingFacts(nuancedEn, xiaoGuoFacts, knowledge, "en").valid).toBe(true);
  });

  it("enforces still-hexagram and Use of Nine / Use of Six rules accurately", async () => {
    const stillKnowledge = await buildDeepReadingKnowledgeBundle(stillQianFacts);
    const validStill = makeZhReport({
      whyThisReading: "本卦为第1卦乾，无动爻，无之卦，宜保持稳健推进而不急于变化。",
    });
    expect(validateDeepReadingIchingFacts(validStill, stillQianFacts, stillKnowledge, "zh-Hans").valid).toBe(true);

    const hallucinatedRelating = makeZhReport({
      whyThisReading: "本卦为第1卦乾，变卦为第2卦坤，动爻落在第1爻。",
    });
    const hallucinatedRes = validateDeepReadingIchingFacts(hallucinatedRelating, stillQianFacts, stillKnowledge, "zh-Hans");
    expect(hallucinatedRes.valid).toBe(false);
    expect(hallucinatedRes.violations.some((v) => v.code === "STILL_HEXAGRAM_RELATING_HALLUCINATION")).toBe(true);

    // Use of Nine allowed ONLY on Qian all_lines_moving
    const allQianKnowledge = await buildDeepReadingKnowledgeBundle(allMovingQianFacts);
    const validUseNine = makeZhReport({
      whyThisReading: "本卦为第1卦乾，六爻皆动，宜以用九“见群龙无首，吉”为总纲，之卦为第2卦坤。",
    });
    expect(validateDeepReadingIchingFacts(validUseNine, allMovingQianFacts, allQianKnowledge, "zh-Hans").valid).toBe(true);

    const wrongUseSix = makeZhReport({
      whyThisReading: "本卦为第1卦乾，六爻皆动，宜以用六为总纲，之卦为第2卦坤。",
    });
    const wrongUseSixRes = validateDeepReadingIchingFacts(wrongUseSix, allMovingQianFacts, allQianKnowledge, "zh-Hans");
    expect(wrongUseSixRes.valid).toBe(false);
    expect(wrongUseSixRes.violations.some((v) => v.code === "USE_LINE_MISMATCH")).toBe(true);

    // Canonical cast facts & correction feedback formatter smoke check
    const canonical = buildCanonicalCastFacts(allMovingQianFacts, allQianKnowledge);
    expect(canonical.useLine?.labelZh).toBe("用九");
    const feedback = formatFactCorrectionFeedback([], wrongUseSixRes.violations, allMovingQianFacts, allQianKnowledge, "zh-Hans");
    expect(feedback).toContain("USE_LINE_MISMATCH");
    expect(feedback).toContain("第1卦乾");
  });
});
