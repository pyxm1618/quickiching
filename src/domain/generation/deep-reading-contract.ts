import { z } from "zod";
import { deterministicFactsSchema } from "./schemas";
import { SCENES, normalizeScene } from "@/domain/casting/types";

const sceneSchema = z.preprocess(
  (value) => typeof value === "string" ? (normalizeScene(value) ?? value) : value,
  z.enum(SCENES),
);

const CJK_SCRIPT_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const NON_MEANINGFUL_RE = /[\s\p{P}\p{S}]+/gu;

export function hasMinimumCoreQuestionLength(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 1000) return false;
  if (CJK_SCRIPT_RE.test(trimmed)) {
    const meaningful = trimmed.replace(NON_MEANINGFUL_RE, "");
    return Array.from(meaningful).length >= 2;
  }
  return Array.from(trimmed).length >= 8;
}

export const deepReadingEvidenceSchema = z.object({
  id: z.string().min(1).max(120),
  source: z.enum([
    "king_wen_judgment",
    "king_wen_image",
    "king_wen_line",
    "king_wen_use_line",
    "interpretation_theme",
    "interpretation_meaning",
    "interpretation_strength",
    "interpretation_challenge",
    "interpretation_orientation",
    "interpretation_structure",
    "interpretation_transition",
    "interpretation_stability",
    "line_theme",
    "line_meaning",
    "line_dynamic",
    "line_caution",
    "line_reflection",
    "relating_judgment",
    "relating_image",
    "relating_meaning",
  ]),
  hexagramNumber: z.number().int().min(1).max(64),
  linePosition: z.number().int().min(1).max(6).optional(),
  content: z.string().trim().min(1).max(4000),
}).strict().superRefine((evidence, issueContext) => {
  const isLine = evidence.source === "king_wen_line"
    || evidence.source.startsWith("line_");
  if (isLine && evidence.linePosition === undefined) {
    issueContext.addIssue({ code: z.ZodIssueCode.custom, path: ["linePosition"], message: "Line evidence needs a position." });
  }
  if (!isLine && evidence.linePosition !== undefined) {
    issueContext.addIssue({ code: z.ZodIssueCode.custom, path: ["linePosition"], message: "Non-line evidence cannot cite a line position." });
  }
});

export const deepReadingKnowledgeBundleSchema = z.object({
  version: z.string().min(1).max(120),
  primary: z.object({
    number: z.number().int().min(1).max(64),
    name: z.string().min(1),
    chineseName: z.string().min(1),
    judgment: z.string().min(1),
    image: z.string().min(1),
    interpretation: z.object({
      coreTheme: z.string().min(1),
      coreMeaning: z.string().min(1),
      strength: z.string().min(1),
      challenge: z.string().min(1),
      orientation: z.string().min(1),
      structureInterpretation: z.string().min(1),
      transitionTheme: z.string().min(1),
      stabilityTheme: z.string().min(1),
    }).strict(),
  }).strict(),
  changingLines: z.array(z.object({
    position: z.number().int().min(1).max(6),
    lineValue: z.union([z.literal(6), z.literal(9)]),
    classicalText: z.string().min(1),
    theme: z.string().min(1),
    meaning: z.string().min(1),
    changeDynamic: z.string().min(1),
    caution: z.string().min(1),
    reflection: z.string().min(1),
    synthesisPhrase: z.string().min(1),
  }).strict()).max(6),
  relating: z.object({
    number: z.number().int().min(1).max(64),
    name: z.string().min(1),
    chineseName: z.string().min(1),
    judgment: z.string().min(1),
    image: z.string().min(1),
    coreMeaning: z.string().min(1),
    orientation: z.string().min(1),
  }).strict().nullable(),
  structuralChange: z.string().min(1),
  evidence: z.array(deepReadingEvidenceSchema).min(1).max(100),
}).strict();

export const deepReadingRequestSchema = z.object({
  locale: z.enum(["en", "zh-Hans"]).default("en"),
}).strict();

export const activeDeepReadingContextSnapshotSchema = z.object({
  schemaVersion: z.literal("deep-reading-context-v2"),
  coreQuestionAtCast: z.string().trim().min(2).max(1000).refine(
    hasMinimumCoreQuestionLength,
    { message: "Question must be at least 2 CJK characters or 8 non-CJK characters." },
  ),
  scene: sceneSchema,
  castMethod: z.enum(["three_coin", "yarrow_stalk", "mei_hua_number_time", "manual"]),
  methodVersion: z.string().min(1).max(120),
  facts: deterministicFactsSchema,
  snapshotAt: z.string().datetime({ offset: true }),
  knowledgeVersion: z.string().min(1).max(120),
  risk: z.object({
    status: z.literal("allowed"),
    ruleVersion: z.string().min(1).max(120),
    reasonCode: z.string().min(1).max(120),
  }).strict(),
  knowledge: deepReadingKnowledgeBundleSchema,
  locale: z.enum(["en", "zh-Hans"]),
}).strict().superRefine((snapshot, issueContext) => {
  if (snapshot.castMethod !== snapshot.facts.method) {
    issueContext.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["facts", "method"],
      message: "Deep Reading snapshot method must match the sealed cast method.",
    });
  }
  if (snapshot.methodVersion !== snapshot.facts.algorithmVersion) {
    issueContext.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["facts", "algorithmVersion"],
      message: "Deep Reading snapshot version must match the sealed cast algorithm version.",
    });
  }
});

export const deepReadingContextSnapshotSchema = activeDeepReadingContextSnapshotSchema;
export type ActiveDeepReadingContextSnapshot = z.infer<typeof activeDeepReadingContextSnapshotSchema>;

const CJK_REPORT_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/u;
const HAN_CHAR_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/gu;
const LATIN_CHAR_RE = /[A-Za-z]/gu;
// High-confidence English prose run: 4+ consecutive lowercase English words.
// Permits Title Case institutional/brand names (e.g. "The University of North Carolina at Chapel Hill")
// and acronyms while rejecting embedded English prose sentences inside zh-Hans fields.
const LOWERCASE_ENGLISH_PROSE_RUN_RE = /(?:^|[\s,;:()/"'—–-])(?:[a-z]+(?:['’-][a-z]+)*[\s,;:()/"'—–-]+){3,}[a-z]+(?:['’-][a-z]+)*(?=$|[\s.,!?;:()/"'—–-])/u;
const CJK_SENTENCE_PUNCT_RE = /[。！？]/u;

function createReadingReportSchema(limits: { proseMin: number; itemMin: number; disclaimerMin: number }) {
  return z.object({
    schemaVersion: z.literal("deep-reading-v3"),
    readingVariant: z.enum(["standard", "still_hexagram", "multiple_moving", "all_lines_moving"]),
    directAnswer: z.string().trim().min(limits.proseMin).max(2400),
    whyThisReading: z.string().trim().min(limits.proseMin).max(3000),
    whatMattersMost: z.array(z.string().trim().min(limits.itemMin).max(700)).min(1).max(3),
    whatToDoNext: z.array(z.string().trim().min(limits.itemMin).max(700)).min(1).max(3),
    uncertaintyAndBoundaries: z.string().trim().min(limits.proseMin).max(2400),
    interpretiveBasisReferences: z.array(z.object({ evidenceId: z.string().min(1).max(120) }).strict()).min(1).max(20),
    disclaimer: z.string().trim().min(limits.disclaimerMin).max(600),
  }).strict();
}

const baseEnReadingReportSchema = createReadingReportSchema({ proseMin: 80, itemMin: 20, disclaimerMin: 20 });
const baseZhReadingReportSchema = createReadingReportSchema({ proseMin: 40, itemMin: 10, disclaimerMin: 10 });

type BaseDeepReadingReport = z.infer<typeof baseZhReadingReportSchema>;
type ReportFieldKind = "prose" | "item";

function isFieldLanguageConsistent(
  value: string,
  locale: "en" | "zh-Hans",
  kind: ReportFieldKind,
): boolean {
  const trimmed = value.trim();
  const hanCount = (trimmed.match(HAN_CHAR_RE) ?? []).length;

  if (locale === "zh-Hans") {
    const minHan = kind === "prose" ? 12 : 5;
    if (hanCount < minHan) return false;
    if (LOWERCASE_ENGLISH_PROSE_RUN_RE.test(trimmed)) return false;
    return true;
  }

  const latinCharCount = (trimmed.match(LATIN_CHAR_RE) ?? []).length;
  const maxAllowedHan = kind === "prose" ? 4 : 2;
  if (latinCharCount === 0) return false;
  if (hanCount > maxAllowedHan || CJK_SENTENCE_PUNCT_RE.test(trimmed)) return false;
  return true;
}

export function validateDeepReadingLanguage(
  report: Pick<
    BaseDeepReadingReport,
    "directAnswer" | "whyThisReading" | "whatMattersMost" | "whatToDoNext" | "uncertaintyAndBoundaries" | "disclaimer"
  >,
  locale: "en" | "zh-Hans",
): { valid: boolean; invalidFields: string[] } {
  const invalidFields: string[] = [];
  const check = (value: string, fieldPath: string, kind: ReportFieldKind) => {
    if (!isFieldLanguageConsistent(value, locale, kind)) {
      invalidFields.push(fieldPath);
    }
  };

  check(report.directAnswer, "directAnswer", "prose");
  check(report.whyThisReading, "whyThisReading", "prose");
  report.whatMattersMost.forEach((item, index) => check(item, `whatMattersMost.${index}`, "item"));
  report.whatToDoNext.forEach((item, index) => check(item, `whatToDoNext.${index}`, "item"));
  check(report.uncertaintyAndBoundaries, "uncertaintyAndBoundaries", "prose");
  check(report.disclaimer, "disclaimer", "item");

  return { valid: invalidFields.length === 0, invalidFields };
}

function refineReportLanguage(
  report: BaseDeepReadingReport,
  locale: "en" | "zh-Hans",
  ctx: z.RefinementCtx,
) {
  const result = validateDeepReadingLanguage(report, locale);
  if (result.valid) return;
  for (const field of result.invalidFields) {
    const path = field.split(".").map((segment) => (/^\d+$/.test(segment) ? Number(segment) : segment));
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path,
      message: locale === "zh-Hans"
        ? "Chinese report field must be written in Simplified Chinese without English prose."
        : "English report field must be written in English without Chinese prose.",
    });
  }
}

export const enReadingReportSchema = baseEnReadingReportSchema.superRefine((report, ctx) => {
  refineReportLanguage(report, "en", ctx);
});

export const zhReadingReportSchema = baseZhReadingReportSchema.superRefine((report, ctx) => {
  refineReportLanguage(report, "zh-Hans", ctx);
});

export function readingReportSchemaForLocale(locale: "en" | "zh-Hans") {
  return locale === "zh-Hans" ? zhReadingReportSchema : enReadingReportSchema;
}

// Locale-aware fallback schema: preserves the original 80/20 quality bar for English prose
// while allowing compact Chinese (CJK) prose at 40/10.
export const readingReportSchema = baseZhReadingReportSchema.superRefine((report, ctx) => {
  const checkField = (value: string, path: Array<string | number>, englishMin: number) => {
    if (!CJK_REPORT_RE.test(value) && value.trim().length < englishMin) {
      ctx.addIssue({
        code: z.ZodIssueCode.too_small,
        minimum: englishMin,
        type: "string",
        inclusive: true,
        path,
        message: `English field must contain at least ${englishMin} characters.`,
      });
    }
  };
  checkField(report.directAnswer, ["directAnswer"], 80);
  checkField(report.whyThisReading, ["whyThisReading"], 80);
  checkField(report.uncertaintyAndBoundaries, ["uncertaintyAndBoundaries"], 80);
  checkField(report.disclaimer, ["disclaimer"], 20);
  report.whatMattersMost.forEach((item, index) => checkField(item, ["whatMattersMost", index], 20));
  report.whatToDoNext.forEach((item, index) => checkField(item, ["whatToDoNext", index], 20));
});

export type DeepReadingKnowledgeBundle = z.infer<typeof deepReadingKnowledgeBundleSchema>;
export type DeepReadingContextSnapshot = z.infer<typeof deepReadingContextSnapshotSchema>;
export type DeepReadingReport = z.infer<typeof readingReportSchema>;

export type DeepReadingEvidenceScope = {
  primaryHexagramNumber: number;
  relatingHexagramNumber: number | null;
  movingLinePositions: readonly number[];
  readingVariant: DeepReadingContextSnapshot["facts"]["readingVariant"];
  locale?: "en" | "zh-Hans";
};

export function validateDeepReadingEvidence(
  candidate: unknown,
  knowledge: DeepReadingKnowledgeBundle,
  scope: DeepReadingEvidenceScope,
): { valid: boolean; invalidEvidenceIds: string[] } {
  const baseSchema = scope.locale === "zh-Hans"
    ? baseZhReadingReportSchema
    : scope.locale === "en"
      ? baseEnReadingReportSchema
      : readingReportSchema;
  const parsed = baseSchema.safeParse(candidate);
  if (!parsed.success || parsed.data.interpretiveBasisReferences.length === 0) {
    return { valid: false, invalidEvidenceIds: ["EVIDENCE_REQUIRED"] };
  }

  if (parsed.data.readingVariant !== scope.readingVariant) {
    return { valid: false, invalidEvidenceIds: ["READING_VARIANT_MISMATCH"] };
  }

  if (scope.locale && !validateDeepReadingLanguage(parsed.data, scope.locale).valid) {
    return { valid: false, invalidEvidenceIds: ["LANGUAGE_MISMATCH"] };
  }

  const evidenceById = new Map(knowledge.evidence.map((item) => [item.id, item]));
  const invalidEvidenceIds = [...new Set(parsed.data.interpretiveBasisReferences.flatMap(({ evidenceId }) => {
    const evidence = evidenceById.get(evidenceId);
    if (!evidence) return [evidenceId];
    if (evidence.source.startsWith("relating_") && evidence.hexagramNumber !== scope.relatingHexagramNumber) {
      return [evidenceId];
    }
    if (!evidence.source.startsWith("relating_") && evidence.hexagramNumber !== scope.primaryHexagramNumber) {
      return [evidenceId];
    }
    if (evidence.linePosition !== undefined && !scope.movingLinePositions.includes(evidence.linePosition)) {
      return [evidenceId];
    }
    return [];
  }))];

  return { valid: invalidEvidenceIds.length === 0, invalidEvidenceIds };
}

export function deepReadingVariantPolicy(variant: DeepReadingContextSnapshot["facts"]["readingVariant"]): string {
  switch (variant) {
    case "still_hexagram":
      return "Treat the primary hexagram as the stable pattern. Do not claim that a transition or relating hexagram exists.";
    case "standard":
      return "Use the single changing line as the central cast-specific evidence.";
    case "multiple_moving":
      return "Synthesize the active lines together, showing how their tensions relate. Do not mechanically repeat each line or declare one line a universal rule.";
    case "all_lines_moving":
      return "Treat the cast as a special all-lines-moving contrast between the primary and relating hexagrams. When primary.use_line (Use of Nine / Use of Six) is present in the evidence bundle, anchor the transition in it. Do not apply the single-line policy; state the added interpretive uncertainty.";
  }
}
