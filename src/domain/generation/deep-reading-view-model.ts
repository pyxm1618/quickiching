import {
  readingReportSchema as activeReadingReportSchema,
} from "./deep-reading-contract";
import {
  storedDeepReadingContextSnapshotSchema,
  historicalDeepReadingReportSchema,
  isHistoricalDeepReadingSnapshot,
  HISTORICAL_THREE_COIN_SNAPSHOT_VERSION,
} from "./deep-reading-history";

export type AiDeepReadingViewModel = {
  schemaVersion: "ai-deep-reading-view-v1";
  coreLead: string;
  coreDetail: string;
  whyItems: string[];
  changeItems: string[];
  actionSignals: string[];
  observeSignals: string[];
  nextSteps: string[];
  disclaimer: string;
  sourceSchemaVersion?: "deep-reading-v2" | "deep-reading-v3";
  evidenceIds?: string[];
};

export type DeepReadingPresentationContext = {
  question: string;
  createdAt?: string;
  readOnly?: true;
  castMethod?: string;
  methodVersion?: string;
  snapshotSchemaVersion?: string;
};

function compactUnique(items: Array<string | null | undefined>, limit = 3): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    const value = item?.replace(/\s+/g, " ").trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
    if (result.length >= limit) break;
  }
  return result;
}

function sentencePoints(value: string, limit = 3): string[] {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) return [];
  const matches = normalized.match(/[^.!?。！？]+(?:[.!?。！？]+|$)/gu) ?? [normalized];
  return compactUnique(matches, limit);
}

function splitCoreAnswer(value: string): { lead: string; detail: string } {
  const paragraphs = value
    .split(/\n{2,}/u)
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  if (paragraphs.length > 1) {
    return { lead: paragraphs[0], detail: paragraphs.slice(1).join(" ") };
  }
  const sentences = sentencePoints(value, 8);
  if (sentences.length <= 1) return { lead: value.trim(), detail: "" };
  return { lead: sentences[0], detail: sentences.slice(1).join(" ") };
}

export function normalizeDeepReadingContext(snapshot: unknown): DeepReadingPresentationContext | null {
  const parsed = storedDeepReadingContextSnapshotSchema.safeParse(snapshot);
  if (!parsed.success) return null;
  return {
    question: parsed.data.coreQuestionAtCast,
    createdAt: parsed.data.snapshotAt,
    ...(isHistoricalDeepReadingSnapshot(parsed.data) ? {
      readOnly: true as const,
      castMethod: parsed.data.castMethod,
      methodVersion: parsed.data.methodVersion,
      snapshotSchemaVersion: parsed.data.schemaVersion,
    } : {}),
  };
}

export function normalizeDeepReadingViewModel(
  report: unknown,
  snapshot?: unknown,
): AiDeepReadingViewModel | null {
  const parsedSnapshot = storedDeepReadingContextSnapshotSchema.safeParse(snapshot);
  if (snapshot != null && !parsedSnapshot.success) return null;
  const contextSnapshot = parsedSnapshot.success ? parsedSnapshot.data : null;

  const active = activeReadingReportSchema.safeParse(report);
  if (active.success && contextSnapshot && isHistoricalDeepReadingSnapshot(contextSnapshot)
    && active.data.readingVariant !== contextSnapshot.facts.readingVariant) return null;
  if (active.success && contextSnapshot && isHistoricalDeepReadingSnapshot(contextSnapshot)
    && contextSnapshot.schemaVersion !== HISTORICAL_THREE_COIN_SNAPSHOT_VERSION) {
    return {
      schemaVersion: "ai-deep-reading-view-v1", sourceSchemaVersion: active.data.schemaVersion,
      coreLead: active.data.directAnswer, coreDetail: "", whyItems: [active.data.whyThisReading],
      changeItems: active.data.whatMattersMost, actionSignals: active.data.whatMattersMost,
      observeSignals: [active.data.uncertaintyAndBoundaries], nextSteps: active.data.whatToDoNext,
      disclaimer: active.data.disclaimer,
      evidenceIds: active.data.interpretiveBasisReferences.map(({ evidenceId }) => evidenceId),
    };
  }
  if (active.success && contextSnapshot?.schemaVersion !== HISTORICAL_THREE_COIN_SNAPSHOT_VERSION) {
    const core = splitCoreAnswer(active.data.directAnswer);
    return {
      schemaVersion: "ai-deep-reading-view-v1",
      coreLead: core.lead,
      coreDetail: core.detail,
      whyItems: sentencePoints(active.data.whyThisReading, 3),
      changeItems: compactUnique([
        contextSnapshot?.knowledge.structuralChange,
        contextSnapshot?.knowledge.relating?.coreMeaning,
        ...active.data.whatMattersMost,
      ], 3),
      actionSignals: compactUnique(active.data.whatMattersMost, 3),
      observeSignals: compactUnique([
        ...(contextSnapshot?.knowledge.changingLines.map((line) => line.caution) ?? []),
        ...sentencePoints(active.data.uncertaintyAndBoundaries, 3),
      ], 3),
      nextSteps: compactUnique(active.data.whatToDoNext, 3),
      disclaimer: active.data.disclaimer,
    };
  }

  const historical = historicalDeepReadingReportSchema.safeParse(report);
  if (historical.success && contextSnapshot?.schemaVersion === HISTORICAL_THREE_COIN_SNAPSHOT_VERSION
    && historical.data.readingVariant === contextSnapshot.facts.readingVariant) {
    // Retain all v2 text/items, rather than truncating four tensions or five
    // signals to the current v3 three-item presentation limits.
    return {
      schemaVersion: "ai-deep-reading-view-v1",
      sourceSchemaVersion: historical.data.schemaVersion,
      coreLead: historical.data.directAnswer,
      coreDetail: "",
      whyItems: [historical.data.situationMapping],
      changeItems: historical.data.keyTensions,
      actionSignals: [historical.data.conditionalDirection],
      observeSignals: [...historical.data.signalsToWatch, historical.data.uncertaintyAndBoundaries],
      nextSteps: [historical.data.practicalReflection],
      disclaimer: historical.data.disclaimer,
      evidenceIds: historical.data.interpretiveBasisReferences.map(({ evidenceId }) => evidenceId),
    };
  }

  return null;
}
