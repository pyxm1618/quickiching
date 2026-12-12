import { z } from "zod";
import { deterministicFactsSchema } from "./schemas";
import { activeDeepReadingContextSnapshotSchema } from "./deep-reading-contract";

// Read-only contracts evidenced by the original 2026-10-27 / 2026-10-31
// deliveries and their owner-scoped 2026-12-07 reconciliation. Never use these
// schemas for a reservation, workflow, provider input or a new cast.
export const HISTORICAL_MEI_HUA_METHOD = "mei_hua_current_time";
export const HISTORICAL_MEI_HUA_VERSION = "mei-hua-gregorian-current-time-v2";
export const HISTORICAL_THREE_COIN_SNAPSHOT_VERSION = "deep-reading-context-v1";
export type ReadableCastingMethod = z.infer<typeof deterministicFactsSchema>["method"] | typeof HISTORICAL_MEI_HUA_METHOD;

const snapshotFields = activeDeepReadingContextSnapshotSchema.innerType();
const historicalCoreQuestionSchema = z.string().trim().min(8).max(1000);
const historicalMeiHuaSnapshotSchema = snapshotFields.extend({
  coreQuestionAtCast: historicalCoreQuestionSchema,
  castMethod: z.literal(HISTORICAL_MEI_HUA_METHOD),
  methodVersion: z.literal(HISTORICAL_MEI_HUA_VERSION),
  facts: deterministicFactsSchema.extend({
    method: z.literal(HISTORICAL_MEI_HUA_METHOD),
    algorithmVersion: z.literal(HISTORICAL_MEI_HUA_VERSION),
    classicMappingVersion: z.literal("king-wen-v1"),
  }).strict(),
}).strict();

const contextList = z.array(z.string().trim().min(1).max(240)).max(8);
const historicalEnrichmentSchema = z.object({
  contextNotes: z.string().trim().max(2000).default(""),
  options: contextList.default([]),
  constraints: contextList.default([]),
  concerns: contextList.default([]),
  interpretationGoal: z.enum([
    "what_do_i_need_to_see_clearly", "what_should_i_pay_attention_to_next",
    "how_should_i_act", "what_is_the_likely_direction",
  ]),
  locale: z.enum(["en", "zh-Hans"]),
}).strict().superRefine((context, issues) => {
  const text = [context.contextNotes, ...context.options, ...context.constraints, ...context.concerns].filter(Boolean).join(" ");
  if (Array.from(text).length < 24) issues.addIssue({ code: z.ZodIssueCode.custom, path: ["contextNotes"], message: "Historical context needs at least 24 characters." });
});

const historicalThreeCoinSnapshotSchema = snapshotFields.omit({ locale: true }).extend({
  coreQuestionAtCast: historicalCoreQuestionSchema,
  schemaVersion: z.literal(HISTORICAL_THREE_COIN_SNAPSHOT_VERSION),
  castMethod: z.literal("three_coin"),
  methodVersion: z.literal("three-coin-v1"),
  facts: deterministicFactsSchema.extend({
    method: z.literal("three_coin"), algorithmVersion: z.literal("three-coin-v1"), classicMappingVersion: z.literal("king-wen-v1"),
  }).strict(),
  context: historicalEnrichmentSchema,
}).strict();

export const storedDeepReadingContextSnapshotSchema = z.union([
  activeDeepReadingContextSnapshotSchema,
  historicalMeiHuaSnapshotSchema,
  historicalThreeCoinSnapshotSchema,
]);
export type StoredDeepReadingContextSnapshot = z.infer<typeof storedDeepReadingContextSnapshotSchema>;
export type HistoricalDeepReadingContextSnapshot = z.infer<typeof historicalMeiHuaSnapshotSchema> | z.infer<typeof historicalThreeCoinSnapshotSchema>;

export function isHistoricalDeepReadingSnapshot(snapshot: StoredDeepReadingContextSnapshot): snapshot is HistoricalDeepReadingContextSnapshot {
  return snapshot.castMethod === HISTORICAL_MEI_HUA_METHOD || snapshot.schemaVersion === HISTORICAL_THREE_COIN_SNAPSHOT_VERSION;
}

// Original v2 report bounds. No commercial-reading-v1 or unknown-version fallback.
export const historicalDeepReadingReportSchema = z.object({
  schemaVersion: z.literal("deep-reading-v2"),
  readingVariant: z.enum(["standard", "still_hexagram", "multiple_moving", "all_lines_moving"]),
  directAnswer: z.string().trim().min(80).max(2400),
  situationMapping: z.string().trim().min(80).max(3000),
  keyTensions: z.array(z.string().trim().min(20).max(700)).min(1).max(4),
  conditionalDirection: z.string().trim().min(80).max(2400),
  signalsToWatch: z.array(z.string().trim().min(20).max(600)).min(1).max(5),
  practicalReflection: z.string().trim().min(80).max(2400),
  uncertaintyAndBoundaries: z.string().trim().min(80).max(2400),
  interpretiveBasisReferences: z.array(z.object({ evidenceId: z.string().min(1).max(120) }).strict()).min(1).max(20),
  disclaimer: z.string().trim().min(20).max(600),
}).strict();
