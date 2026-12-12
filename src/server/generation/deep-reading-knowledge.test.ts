import { describe, expect, it } from "vitest";
import { buildHexagramResult } from "@/domain/casting/hexagrams/compute";
import type { DeterministicFacts } from "@/domain/generation/schemas";
import { deepReadingVariantPolicy } from "@/domain/generation/deep-reading-contract";
import { buildDeepReadingKnowledgeBundle } from "./deep-reading-knowledge";

function facts(lines: [6 | 7 | 8 | 9, 6 | 7 | 8 | 9, 6 | 7 | 8 | 9, 6 | 7 | 8 | 9, 6 | 7 | 8 | 9, 6 | 7 | 8 | 9]): DeterministicFacts {
  const result = buildHexagramResult({ lineValuesBottomUp: lines, method: "three_coin", algorithmVersion: "three-coin-v1" });
  const variant = result.movingLinePositions.length === 0
    ? "still_hexagram"
    : result.movingLinePositions.length === 6
      ? "all_lines_moving"
      : result.movingLinePositions.length > 1
        ? "multiple_moving"
        : "standard";
  return {
    method: "three_coin",
    algorithmVersion: result.algorithmVersion,
    classicMappingVersion: result.classicMappingVersion,
    lineValuesBottomUp: [...result.lineValuesBottomUp] as DeterministicFacts["lineValuesBottomUp"],
    primaryHexagramNumber: result.primaryHexagramNumber,
    movingLinePositions: [...result.movingLinePositions],
    relatingHexagramNumber: result.relatingHexagramNumber,
    readingVariant: variant,
  };
}

describe("Deep Reading knowledge bundle", () => {
  it("keeps a still cast stable and omits line/relating evidence as well as transition evidence", async () => {
    const castFacts = facts([7, 7, 8, 8, 7, 8]);
    const knowledge = await buildDeepReadingKnowledgeBundle(castFacts);
    expect(knowledge.changingLines).toEqual([]);
    expect(knowledge.relating).toBeNull();
    expect(knowledge.structuralChange).toContain("No lines change");
    expect(deepReadingVariantPolicy("still_hexagram")).toContain("Do not claim");

    // Transition evidence must be strictly omitted for still_hexagram
    expect(knowledge.evidence.some((item) => item.id === "primary.transition")).toBe(false);
    expect(knowledge.evidence.some((item) => item.source === "interpretation_transition")).toBe(false);

    // Stable primary evidence must still be present
    expect(knowledge.evidence.some((item) => item.id === "primary.stability")).toBe(true);
    expect(knowledge.evidence.some((item) => item.id === "primary.judgment")).toBe(true);
    expect(knowledge.evidence.some((item) => item.id === "primary.image")).toBe(true);
    expect(knowledge.evidence.some((item) => item.id === "primary.core_meaning")).toBe(true);
  });

  it("validator rejects a still_hexagram report citing a non-existent transition evidence", async () => {
    const { validateDeepReadingEvidence } = await import("@/domain/generation/deep-reading-contract");
    const castFacts = facts([7, 7, 8, 8, 7, 8]);
    const knowledge = await buildDeepReadingKnowledgeBundle(castFacts);

    const candidateReport = {
      schemaVersion: "deep-reading-v3",
      readingVariant: "still_hexagram",
      directAnswer: "The question about the transition timeline is answered directly here with sufficient length to explain the context and cast clearly.",
      whyThisReading: "The stated situation resembles the pressure in the primary pattern; the stability of the cast keeps focus on current conditions.",
      whatMattersMost: ["Wanting swift progression while the underlying situation remains stable and unchanged"],
      whatToDoNext: ["Observable real-world confirmation before committing additional resources"],
      uncertaintyAndBoundaries: "Distinguish between the observed stability of the cast and speculative changes that have not occurred.",
      interpretiveBasisReferences: [
        { evidenceId: "primary.judgment" },
        { evidenceId: "primary.transition" }, // Invalid for still_hexagram!
      ],
      disclaimer: "Reflective interpretation only; does not guarantee external outcomes.",
    };

    const validation = validateDeepReadingEvidence(candidateReport, knowledge, {
      primaryHexagramNumber: castFacts.primaryHexagramNumber,
      relatingHexagramNumber: castFacts.relatingHexagramNumber,
      movingLinePositions: castFacts.movingLinePositions,
      readingVariant: castFacts.readingVariant,
    });

    expect(validation.valid).toBe(false);
    expect(validation.invalidEvidenceIds).toContain("primary.transition");
  });

  it("includes the single moving line's classical text and authored interpretation", async () => {
    const castFacts = facts([7, 7, 9, 8, 7, 8]);
    const knowledge = await buildDeepReadingKnowledgeBundle(castFacts);
    expect(knowledge.changingLines).toHaveLength(1);
    expect(knowledge.changingLines[0]?.position).toBe(castFacts.movingLinePositions[0]);
    expect(knowledge.changingLines[0]?.classicalText).toBeTruthy();
    expect(knowledge.evidence.some((item) => item.id.endsWith(".classical"))).toBe(true);
  });

  it("keeps each active line and states the local multiple-line synthesis policy", async () => {
    const castFacts = facts([9, 7, 9, 8, 7, 8]);
    const knowledge = await buildDeepReadingKnowledgeBundle(castFacts);
    expect(knowledge.changingLines.map((line) => line.position)).toEqual(castFacts.movingLinePositions);
    expect(knowledge.structuralChange).toContain("2 changing lines");
    expect(deepReadingVariantPolicy("multiple_moving")).toContain("Synthesize the active lines together");
  });

  it("uses the explicit all-lines-moving policy with the full primary/relating contrast", async () => {
    const castFacts = facts([6, 9, 6, 9, 6, 9]);
    const knowledge = await buildDeepReadingKnowledgeBundle(castFacts);
    expect(castFacts.readingVariant).toBe("all_lines_moving");
    expect(knowledge.changingLines).toHaveLength(6);
    expect(knowledge.relating).not.toBeNull();
    expect(deepReadingVariantPolicy("all_lines_moving")).toContain("special all-lines-moving contrast");
    expect(knowledge.evidence.some((item) => item.id === "primary.use_line")).toBe(false);
  });

  it("injects Qian Use of Nine (用九) and Kun Use of Six (用六) evidence only when all six lines move", async () => {
    const { validateDeepReadingEvidence } = await import("@/domain/generation/deep-reading-contract");

    const qianAll = facts([9, 9, 9, 9, 9, 9]);
    const qianBundle = await buildDeepReadingKnowledgeBundle(qianAll);
    expect(qianAll.primaryHexagramNumber).toBe(1);
    expect(qianAll.readingVariant).toBe("all_lines_moving");
    const qianUseLine = qianBundle.evidence.find((item) => item.id === "primary.use_line");
    expect(qianUseLine).toMatchObject({
      id: "primary.use_line",
      source: "king_wen_use_line",
      hexagramNumber: 1,
    });
    expect(qianUseLine?.content).toContain("用九");
    expect(qianUseLine?.content).toContain("见群龙无首");

    const qianValidation = validateDeepReadingEvidence({
      schemaVersion: "deep-reading-v3",
      readingVariant: "all_lines_moving",
      directAnswer: "乾卦六爻全动提示局势正在发生全面转换，当前最关键的是放下强硬主导的执念，以协同共治面对变化。",
      whyThisReading: "用九指出见群龙无首吉，说明不执着单一领头反而能顺利完成从乾到坤的过渡，但需注意全动不确定性。",
      whatMattersMost: ["避免强行掌控全局，先明确各方协作与退出边界。"],
      whatToDoNext: ["先观察关键合作方的主动承接意愿，再决定是否扩大投入。"],
      uncertaintyAndBoundaries: "六爻全动代表环境变量众多且变化较快，当前解读仅反映趋势方向与反思边界，仍需结合后续实际进展校验。",
      interpretiveBasisReferences: [{ evidenceId: "primary.use_line" }],
      disclaimer: "本解读仅用于结合卦象的个人思考与参考，不构成确定性预测。",
    }, qianBundle, {
      primaryHexagramNumber: qianAll.primaryHexagramNumber,
      relatingHexagramNumber: qianAll.relatingHexagramNumber,
      movingLinePositions: qianAll.movingLinePositions,
      readingVariant: qianAll.readingVariant,
    });
    expect(qianValidation).toEqual({ valid: true, invalidEvidenceIds: [] });

    const kunAll = facts([6, 6, 6, 6, 6, 6]);
    const kunBundle = await buildDeepReadingKnowledgeBundle(kunAll);
    expect(kunAll.primaryHexagramNumber).toBe(2);
    const kunUseLine = kunBundle.evidence.find((item) => item.id === "primary.use_line");
    expect(kunUseLine).toMatchObject({
      id: "primary.use_line",
      source: "king_wen_use_line",
      hexagramNumber: 2,
    });
    expect(kunUseLine?.content).toContain("用六");
    expect(kunUseLine?.content).toContain("利永贞");

    // Non-all-lines-moving Qian does NOT inject primary.use_line
    const qianSingle = facts([9, 7, 7, 7, 7, 7]);
    const qianSingleBundle = await buildDeepReadingKnowledgeBundle(qianSingle);
    expect(qianSingleBundle.evidence.some((item) => item.id === "primary.use_line")).toBe(false);
  });
});
