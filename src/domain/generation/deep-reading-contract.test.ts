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

  it("does not falsely reject concise valid English items/prose or long English institutional proper nouns in Chinese", () => {
    const conciseValidEn = {
      schemaVersion: "deep-reading-v3" as const,
      readingVariant: "standard" as const,
      directAnswer: "Prioritize sustainable collaboration; independently verify organizational commitments before restructuring.",
      whyThisReading: "Organizational responsibilities require disciplined verification; premature commitments create unnecessary vulnerabilities.",
      whatMattersMost: ["Document responsibilities."],
      whatToDoNext: ["Verify deliverables."],
      uncertaintyAndBoundaries: "Unverified organizational circumstances counterbalance interpretive assumptions; substantiate responsibilities independently.",
      interpretiveBasisReferences: [{ evidenceId: "primary.judgment" }],
      disclaimer: "Reflective interpretation.",
    };
    expect(conciseValidEn.whatMattersMost[0].length).toBeGreaterThanOrEqual(20);
    expect(conciseValidEn.directAnswer.length).toBeGreaterThanOrEqual(80);
    expect(conciseValidEn.directAnswer.split(/\s+/).length).toBeLessThan(10);
    expect(readingReportSchemaForLocale("en").safeParse(conciseValidEn).success).toBe(true);
    expect(validateDeepReadingLanguage(conciseValidEn, "en")).toEqual({ valid: true, invalidFields: [] });

    const zhWithLongInstitutionName = {
      schemaVersion: "deep-reading-v3" as const,
      readingVariant: "standard" as const,
      directAnswer: "关于申请 The University of North Carolina at Chapel Hill 的访学与研究机会，建议先核实资助安排与导师指导方式，再决定是否提交最终确认。",
      whyThisReading: "本卦提示当前更适合先把外部条件落到实处；无论对方是 The University of North Carolina at Chapel Hill 还是其他合作机构，重点都在于确认具体支持是否可靠。",
      whatMattersMost: [
        "核实 The University of North Carolina at Chapel Hill 的书面资助条款与时间表。",
      ],
      whatToDoNext: [
        "向 The University of North Carolina at Chapel Hill 项目联系人确认具体入职与报到流程。",
      ],
      uncertaintyAndBoundaries: "卦象仅提供权衡节奏的角度，无法替代你对 The University of North Carolina at Chapel Hill 真实录取条件、签证周期与个人预算的直接核实。",
      interpretiveBasisReferences: [{ evidenceId: "primary.judgment" }],
      disclaimer: "本解读仅用于结合卦象的个人思考与参考，不构成确定性预测或专业建议。",
    };
    expect(readingReportSchemaForLocale("zh-Hans").safeParse(zhWithLongInstitutionName).success).toBe(true);
    expect(validateDeepReadingLanguage(zhWithLongInstitutionName, "zh-Hans")).toEqual({ valid: true, invalidFields: [] });
  });

  it("accepts all nine previously verified real gpt-6.2-sol outputs offline without false positives", () => {
    const verifiedRealOutputs: Array<{ id: string; locale: "en" | "zh-Hans"; report: unknown }> = [
      {
        id: "real-1-zh-short-single",
        locale: "zh-Hans",
        report: {
          schemaVersion: "deep-reading-v3",
          readingVariant: "standard",
          directAnswer: "可以主动看看新机会，但不必把找工作和决定离职绑在一起。等有了具体机会，再和现职比较：哪里更能发挥你的能力，哪里有人能给你有用的反馈，团队要做的事是否清楚。如果新机会在你看重的方面确实更合适，再考虑换工作。",
          whyThisReading: "乾卦重在主动，但有行动的能力，不等于现在就该做决定。这一卦只有九二动，爻辞说「见龙在田，利见大人」：与其独自判断自己适合什么，不如把能力放到实际工作情境中检验，听听有经验的人怎么看。乾变同人，又把重点落到共事上：看新机会时，除了看岗位本身，也要弄清团队在解决什么问题、你会怎样参与。",
          whatMattersMost: [
            "把探索机会和决定离职分开，不把初步认可当成岗位合适的证据。",
            "比较现职和新机会时，留意哪一边更能让你发挥所长并得到具体反馈。",
            "比起团队是否聊得来，更值得确认的是大家要做什么、怎样分工。",
          ],
          whatToDoNext: [
            "挑一两个感兴趣的岗位，对照实际职责，写下你已有的相关经验和仍需确认的地方。",
            "请一位熟悉相关岗位的人看一项你的工作成果，问清它能胜任哪些任务、还有什么不足。",
            "如果有机会与新团队交流，问他们近期最重要的任务是什么，以及会怎样判断这个岗位做得好不好。",
          ],
          uncertaintyAndBoundaries: "这次卦象能提示你怎样比较，却不能判断现职是否值得留下，也不能证明新岗位一定更好。你没有提供现职情况或具体的新机会，关键差异还需要靠实际职责、交流和反馈来核实；在这些信息明确之前，不必把探索当成承诺。",
          interpretiveBasisReferences: [{ evidenceId: "primary.core_meaning" }],
          disclaimer: "本解读仅供个人思考与参考，不是对求职结果的预测，也不能替代你对实际工作条件的判断。",
        },
      },
      {
        id: "real-2-zh-still",
        locale: "zh-Hans",
        report: {
          schemaVersion: "deep-reading-v3",
          readingVariant: "still_hexagram",
          directAnswer: "今年的财运，大有卦给出的整体调子偏积极，但重点在于把已有的资源用好，而不是等某个时点突然进账。若年内出现额外收入或可用的资源，更值得观察的是：这些增量能否留下来、持续发挥作用，而不是只让当月的数字好看。",
          whyThisReading: "大有卦的卦辞说「元亨」，给出的是较为开阔的整体基调，并不是具体的进账预告。大有的重点在于有了资源之后，能否分配得当、使用有度。本卦没有动爻，因此更适合把这条主线贯穿全年理解，而不是据此划分上半年和下半年的旺淡。",
          whatMattersMost: [
            "区分一时的进账与能够持续积累的成果。",
            "资源宽裕时，留意新增支出是否带来了实际价值。",
          ],
          whatToDoNext: [
            "每月回看一次实际收支，分清经常性收入和偶发进账。",
            "若有额外进账，月底回顾它用在了哪里、还剩多少。",
          ],
          uncertaintyAndBoundaries: "这次静卦提供的是理解全年财务节奏的一条主线，不能判断哪个月会进账、收入会增加多少，也不能保证年底有结余。你的实际收支和年内变动并不在卦象所能确认的范围内，具体走势仍要以实际记录为准。",
          interpretiveBasisReferences: [{ evidenceId: "primary.judgment" }],
          disclaimer: "本解读仅供个人思考与参考，不构成确定性预测或专业财务建议。",
        },
      },
      {
        id: "real-3-zh-multi-moving",
        locale: "zh-Hans",
        report: {
          schemaVersion: "deep-reading-v3",
          readingVariant: "multiple_moving",
          directAnswer: "接下来，先把日常相处过稳，不急着给关系定方向。若你们都愿意继续，就从一件双方愿意、也做得到的小事开始，看看彼此能否在日常里说到做到。相处得舒服、回应也稳定，再商量下一步；如果一种做法试了几次仍不合适，就谈谈哪里需要调整，不必把坚持这段感情等同于坚持原来的相处方式。",
          whyThisReading: "本卦是恒，重在能长久的相处节奏，而不是把做法固定下来。二、四、五、六爻同动，把两种容易混淆的情况分开了：合适的做法要给它一点时间，不必反复确认或频繁改动；但如果同一种努力屡次得不到回应，继续照做也未必有益。要分辨这两种情况，就看双方各自愿意承担什么、实际能做到什么，而不是把维系关系当成某一方理所当然的责任。由恒到渐，意味着先让眼前这一步在日常里站稳，再谈下一步。",
          whatMattersMost: [
            "把日常能否说到做到，看得比一时的表态更重。",
            "给合适的做法留出时间，也允许反复不奏效的做法改变。",
            "相处的节奏和各自愿意承担的事，应由双方一起商量。",
          ],
          whatToDoNext: [
            "找个方便的时候，各说一件希望保留或调整的相处方式，先选一件双方都愿意试的小事。",
            "约好试行一段时间后聊一次，看看约定有没有做到、双方感受如何，再决定保留还是调整。",
          ],
          uncertaintyAndBoundaries: "卦象能提供的是观察相处方式的角度，不能判断对方的真实想法，也不能预告这段感情的结果。目前不知道你们各自的期待，也不知道哪些做法已经试过。是否适合往前走，要看双方能否坦诚表达、是否愿意回应，以及商量好的事能否在日常里落实。",
          interpretiveBasisReferences: [{ evidenceId: "primary.core_meaning" }],
          disclaimer: "本解读仅用于结合卦象的个人思考与参考，不构成确定性预测或医疗、法律、财务等专业建议。",
        },
      },
      {
        id: "real-4-zh-qian-use-nine",
        locale: "zh-Hans",
        report: {
          schemaVersion: "deep-reading-v3",
          readingVariant: "all_lines_moving",
          directAnswer: "把握这一轮重构，不必先把全局想清楚再行动，也不必急着推动一套完整方案。先弄清哪些变化已经确定、哪些还在讨论，再从你能参与的一处协作问题入手。如果相关同事也认为这处问题值得解决，就一起试一个可撤回的小调整；如果方向或分工还不清楚，就先核实，再决定要不要扩大行动。",
          whyThisReading: "本卦乾六爻全动，变为坤，重点在两卦的整体对照，而不是挑一爻来判断你正处在哪个阶段。乾讲主动作为，也讲时机和分寸；全动以用九「见群龙无首，吉」为转折。放在团队重构里，这不是说不需要负责人，而是提醒你，不必由一个人包揽方向和判断，要让不同成员的经验和判断真正影响方案。坤也不是被动等待，而是根据实际反馈，支持团队接得住、能持续的做法。",
          whatMattersMost: [
            "分清已经确定的调整与仍可讨论的安排，避免把设想当成定案。",
            "让直接参与协作的人指出实际困难，不用个人判断代替共同验证。",
          ],
          whatToDoNext: [
            "把目前掌握的重构信息分成已确认、待确认两类，找相关同事核实一项最影响你当前工作的变化。",
            "如果发现一处分工或交接问题，和相关同事试一次可撤回的小调整，事后看看是否减少了重复确认或遗漏，再决定是否保留。",
          ],
          uncertaintyAndBoundaries: "六爻全动能提供的是乾转坤的整体视角，不能像聚焦一爻那样把判断落在某个具体环节，因此对时机和行动重点的解读有更大的不确定性。卦象不能告诉你重构会怎样落地、你的职责会如何变化，或谁有决定权。是否适合进一步行动，要看已确认的安排、相关同事的反馈，以及小范围尝试的实际结果。",
          interpretiveBasisReferences: [{ evidenceId: "primary.use_line" }],
          disclaimer: "本解读仅供结合卦象进行个人思考，不是确定性预测，也不构成医疗、法律、财务等专业建议。",
        },
      },
      {
        id: "real-5-en-standard",
        locale: "en",
        report: {
          schemaVersion: "deep-reading-v3",
          readingVariant: "standard",
          directAnswer: "I’d lean toward accepting the lateral transfer if you can verify that you’ll have enough authority and timely support to lead the new product line. If you’d be accountable for decisions you can’t make or keep moving without repeated approvals, hold off and ask whether those terms can change.",
          whyThisReading: "Hexagram 47, Oppression, emphasizes making commitments you can keep under real constraints. Its only changing line, line 4, makes the issue more specific: support can be genuine yet arrive too slowly because the process for getting it is cumbersome. The line points toward making that support more direct without losing accountability. Hexagram 29, The Abysmal Water, adds that uncertainty is best handled with reliable routines, one step at a time. For this transfer, the practical test is not just whether people back the new product line, but how that backing would work when a decision is needed.",
          whatMattersMost: [
            "Whether your decision-making authority matches what you’ll be accountable for.",
            "Whether staffing, resources, and help with blocked decisions are available when needed.",
            "Whether there is a reliable way to review progress and adjust as you learn.",
          ],
          whatToDoNext: [
            "Ask the hiring manager which decisions you’d own and which would require approval.",
            "Walk through one plausible early decision and ask who would need to act, how long it would normally take, and what happens if it stalls.",
            "Before deciding, ask for a short written summary of the initial priorities, committed resources, and first review point.",
          ],
          uncertaintyAndBoundaries: "The cast offers a lens for evaluating the transfer, not evidence that your company is slow to act or that the product line will succeed or fail. Your actual authority, resources, and approval process are unknown. Let what you can verify carry more weight than the reading itself.",
          interpretiveBasisReferences: [{ evidenceId: "primary.core_meaning" }],
          disclaimer: "Use this reading as reflective guidance rather than a certain prediction or professional advice.",
        },
      },
      {
        id: "real-6-zh-kun-use-six",
        locale: "zh-Hans",
        report: {
          schemaVersion: "deep-reading-v3",
          readingVariant: "all_lines_moving",
          directAnswer: "面对公司核心业务线的长期转型，宜以有边界的承接为起点，以有依据的主动来推进。先弄清新方向需要什么、你能负责什么，把明确的工作稳稳接住；在职责清楚、实际反馈支持的地方，主动提出并推动下一步。不必等所有问题都有答案才行动，也不必因为转向是全面的，就一次把所有变化都扛下来。",
          whyThisReading: "本卦为坤，六爻全动而变为乾，重点在两卦的整体对照，而不在某一爻单独给出指令。坤的承载不是被动顺从，而是看清实际需要，支持有条件发展的工作，同时守住边界。坤的用六说“利永贞”，放在长期转型里，是说做法可以随反馈调整，判断标准和责任边界却不能随压力任意改变。之卦乾强调主动开创，也讲时机和分寸。因此，从坤到乾不是从配合转为抢主导，而是把承接中看清的条件，转化为自己能够负责的行动。",
          whatMattersMost: [
            "先分清哪些任务确实服务于新方向，哪些还需要澄清。",
            "可靠承接不等于无限兜底，要让责任边界看得见。",
            "主动推进的力度要与职责、条件和实际反馈相匹配。",
          ],
          whatToDoNext: [
            "列出与你工作相关的转型事项，标明哪些已经明确、哪些仍待确认，并核对一项最影响下一步的问题。",
            "在职责范围内选一项可小范围尝试的改动，事先写明要观察什么，再根据结果决定继续、调整还是暂停。",
          ],
          uncertaintyAndBoundaries: "六爻全动适合用来理解从承接到主动推进的整体倾向，但比单爻提示更难定位具体环节，也不能把六爻当作必然依次发生的六个阶段。卦象无法判断公司新方向是否可行、何时见效，也无法确定你的实际权限和可用资源。推进到什么程度，仍要看职责是否明确、条件是否具备，以及小范围尝试得到怎样的反馈。",
          interpretiveBasisReferences: [{ evidenceId: "primary.use_line" }],
          disclaimer: "本解读仅供结合卦象进行个人思考，不是确定性预测，也不能替代实际的经营判断或专业建议。",
        },
      },
      {
        id: "real-7-zh-non-qk-all-moving",
        locale: "zh-Hans",
        report: {
          schemaVersion: "deep-reading-v3",
          readingVariant: "all_lines_moving",
          directAnswer: "把上一轮交付的收尾和下一轮方向的探索分开处理，不必把重启理解成归零。对已经交付的项目，先确认哪些成果需要维护、由谁接手；对重新开启的组织目标和产品路线，先弄清哪些要求已经明确、哪一个问题最影响下一步。方向还没定时，可以先做小范围验证，不必沿用上一轮的交付节奏，急着排出完整路线。",
          whyThisReading: "本卦既济对应项目已经顺利交付，但交付完成不等于成果会自行维持。六爻全动，由既济转为未济，重点在两卦的整体对照，而非由某一爻单独定调：既济提醒你把已经做成的事转入日常维护，未济提醒你分清下一轮还有什么没定、没验证。放到你的处境里，上一轮的完成与下一轮的未定可以同时成立，不必因新方向还不清楚，就把已有成果一并推倒重来。",
          whatMattersMost: [
            "让已交付的成果有明确的维护责任，不要继续靠交付时的推进方式维持。",
            "区分已经明确的组织目标与仍待验证的产品方向，优先弄清最影响下一步的缺口。",
          ],
          whatToDoNext: [
            "和团队做一次简短交接，列出交付后仍需跟进的事项，逐项确认负责人和下一次检查时间。",
            "把下一轮已明确的目标和待确认的问题分开写下，挑出一个最影响路线排序的问题，约定用什么信息来检验、何时回看。",
          ],
          uncertaintyAndBoundaries: "六爻全动比单爻变更难把解读落到某个具体环节，也不能据此判断组织调整会持续多久、哪条产品路线会被选中。交接和探索是并行还是分步，要看已交付事项的维护责任是否明确，以及新目标和路线的约束陆续明确到什么程度。",
          interpretiveBasisReferences: [{ evidenceId: "primary.core_meaning" }],
          disclaimer: "本解读仅用于结合卦象的个人思考与参考，不构成确定性预测或医疗、法律、财务等专业建议。",
        },
      },
      {
        id: "real-8-en-complex-multi",
        locale: "en",
        report: {
          schemaVersion: "deep-reading-v3",
          readingVariant: "multiple_moving",
          directAnswer: "Guide engineering and product toward a decision about what must be ready before the enterprise launch accelerates. If the core platform cannot yet support what the launch would ask of it, prioritize the specific stabilization work that closes that gap. If the platform already meets the agreed readiness criteria and the evidence supports moving faster, advance the launch in stages rather than waiting out both quarters.",
          whyThisReading: "Hexagram 32, Duration, favors a steady purpose without insisting on the same plan. Together, moving lines 2 and 6 favor a pace the teams can sustain without repeatedly reopening the decision. Lines 4 and 5 qualify that steadiness: don't keep funding effort just because it is already underway, and judge each team's commitments by what it actually needs to deliver. That tension matters on both sides: stability work should address a real need, and launch activity should demonstrate readiness rather than merely show motion. Hexagram 53, Development, brings those ideas into sequence: move to the next stage when the current one can support it, not simply because the calendar says to move or wait.",
          whatMattersMost: [
            "Define platform readiness in terms of what the proposed launch would actually require.",
            "Give both stabilization and launch work a clear purpose and a way to tell whether the effort is paying off.",
            "Keep the decision steady between reviews, but reopen it if new evidence changes the readiness picture.",
          ],
          whatToDoNext: [
            "Ask engineering and product to agree on a short list of observable criteria for platform readiness and for advancing the launch.",
            "For each criterion, record what is already known, what still needs checking, and who will bring the evidence.",
            "Set a review date and write down in advance what findings would favor more stabilization, a limited launch step, or faster rollout.",
          ],
          uncertaintyAndBoundaries: "The cast offers a way to sequence the decision, not a diagnosis of your platform or a forecast of enterprise demand. It does not establish whether readiness criteria are already met, how much work remains, or whether waiting carries a greater cost than moving sooner. Those facts should determine the pace.",
          interpretiveBasisReferences: [{ evidenceId: "primary.core_meaning" }],
          disclaimer: "Use this reading as a framework for discussion, not as a prediction or a substitute for your teams' judgment.",
        },
      },
      {
        id: "real-9-zh-e2e-standard",
        locale: "zh-Hans",
        report: {
          schemaVersion: "deep-reading-v3",
          readingVariant: "standard",
          directAnswer: "这次季度核心产品改版，建议先做小范围灰度验证，而不是立即全量发布。前提是能看清试点反馈，并在出现问题时暂停或回退。若灰度结果达到事先约定的标准，再逐步扩大范围，不必把灰度变成没有期限的等待。",
          whyThisReading: "本卦泰强调上下相通，但沟通顺畅不等于发布条件已经成熟。此卦只有六五一爻变动，是判断的关键：六五着重于把关键各方的信任变成清楚、可见的约定，让信息和反馈不只停留在少数人之间。放到这次改版上，就是先让相关各方对灰度看什么、何时扩大、何时暂停有共同判断。泰变需，则提示把等待用来验证条件；条件具备时就推进，而不是抢先一步，也不是一味求稳。",
          whatMattersMost: [
            "让相关各方共享灰度反馈，并对扩大和暂停的条件形成明确共识。",
            "用实际观察判断能否扩大范围，不把推进顺利当作全量就绪的证据。",
          ],
          whatToDoNext: [
            "先约定灰度范围、观察时段，以及核心流程表现、异常率等指标的达标与暂停条件。",
            "确认暂停或回退方式可用后，再开展小范围灰度，并记录实际表现与用户反馈。",
            "观察期结束后按事先约定的标准复盘：达标再逐步扩大，未达标先查明原因。",
          ],
          uncertaintyAndBoundaries: "卦象提供的是发布节奏上的参考，不能预测改版效果，也不能替代上线评审。当前并不知道改版的实际就绪程度、灰度能否覆盖关键使用场景，或回退是否可行；是否以及何时扩大范围，仍应根据验证数据、场景覆盖和回退能力来判断。",
          interpretiveBasisReferences: [{ evidenceId: "primary.core_meaning" }],
          disclaimer: "本解读仅供结合卦象思考与参考，不构成确定性预测，也不替代专业评估。",
        },
      },
    ];

    for (const sample of verifiedRealOutputs) {
      expect(readingReportSchemaForLocale(sample.locale).safeParse(sample.report).success, sample.id).toBe(true);
    }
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
