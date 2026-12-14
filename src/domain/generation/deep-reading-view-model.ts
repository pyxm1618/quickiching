import {
  readingReportSchema as activeReadingReportSchema,
} from "./deep-reading-contract";
import {
  buildCanonicalCastFacts,
  type CanonicalCastFacts,
} from "./iching-fact-guard";
import {
  storedDeepReadingContextSnapshotSchema,
  historicalDeepReadingReportSchema,
  isHistoricalDeepReadingSnapshot,
  HISTORICAL_THREE_COIN_SNAPSHOT_VERSION,
  type StoredDeepReadingContextSnapshot,
} from "./deep-reading-history";

export type AiDeepReadingEvidenceRef = {
  evidenceId: string;
  labelEn: string;
  labelZh: string;
};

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
  evidenceReferences?: AiDeepReadingEvidenceRef[];
  canonicalCastFacts?: CanonicalCastFacts;
};

export type DeepReadingPresentationContext = {
  question: string;
  createdAt?: string;
  readOnly?: true;
  castMethod?: string;
  methodVersion?: string;
  snapshotSchemaVersion?: string;
};

const DOT_PLACEHOLDER = "\uE000";
const CJK_TERMINAL_RE = /[。！？；：”’」』）)]$/u;

function compactUnique(
  items: Array<string | null | undefined>,
  limit = Number.POSITIVE_INFINITY,
): string[] {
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

function protectAbbreviationsAndNumbers(text: string): string {
  return text
    .replace(/\b(e)\.(g)\./gi, `$1${DOT_PLACEHOLDER}$2${DOT_PLACEHOLDER}`)
    .replace(/\b(i)\.(e)\./gi, `$1${DOT_PLACEHOLDER}$2${DOT_PLACEHOLDER}`)
    .replace(
      /\b(etc|vs|mr|mrs|ms|dr|prof|sr|jr|no|fig|st)\./gi,
      `$1${DOT_PLACEHOLDER}`,
    )
    .replace(/(?<=\d)\.(?=\d)/g, DOT_PLACEHOLDER)
    .replace(/(^|\s)(\d+)\.(?=\s)/g, `$1$2${DOT_PLACEHOLDER}`);
}

function restoreProtectedDots(text: string): string {
  return text.replaceAll(DOT_PLACEHOLDER, ".");
}

export function splitReadableSentences(
  value: string,
  limit = Number.POSITIVE_INFINITY,
): string[] {
  const paragraphs = value
    .split(/\r?\n+/u)
    .map((part) => part.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean);
  if (paragraphs.length === 0) return [];

  const sentences: string[] = [];
  for (const paragraph of paragraphs) {
    const protectedText = protectAbbreviationsAndNumbers(paragraph);
    const matches = protectedText.match(
      /(?:[^.!?。！？]|[.!?](?!\s|$|["'”’)\]]*(?:\s|$)))+(?:[.!?。！？]+["'”’」』）)\]]*|$)/gu,
    ) ?? [protectedText];
    for (const part of matches) {
      const restored = restoreProtectedDots(part).trim();
      if (restored) sentences.push(restored);
    }
  }
  return compactUnique(sentences, limit);
}

function joinSentences(sentences: string[]): string {
  let combined = "";
  for (const sentence of sentences) {
    if (!combined) {
      combined = sentence;
    } else if (CJK_TERMINAL_RE.test(combined)) {
      combined += sentence;
    } else {
      combined += ` ${sentence}`;
    }
  }
  return combined;
}

function splitCoreAnswer(value: string): { lead: string; detail: string } {
  const paragraphs = value
    .split(/\r?\n{2,}/u)
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  if (paragraphs.length > 1) {
    return { lead: paragraphs[0], detail: joinSentences(paragraphs.slice(1)) };
  }
  const sentences = splitReadableSentences(value);
  if (sentences.length <= 1) return { lead: value.trim(), detail: "" };
  return { lead: sentences[0], detail: joinSentences(sentences.slice(1)) };
}

function formatSingleEvidenceReference(
  evidenceId: string,
  snapshot: StoredDeepReadingContextSnapshot | null,
): AiDeepReadingEvidenceRef {
  const evidenceItem = snapshot?.knowledge.evidence.find((item) => item.id === evidenceId);
  const primary = snapshot?.knowledge.primary;
  const relating = snapshot?.knowledge.relating ?? null;
  const primarySuffixZh = primary ? `（${primary.chineseName}卦）` : "";
  const primarySuffixEn = primary ? ` (${primary.name})` : "";
  const relatingSuffixZh = relating ? `（${relating.chineseName}卦）` : "";
  const relatingSuffixEn = relating ? ` (${relating.name})` : "";

  const source = evidenceItem?.source;
  const lineMatch = /^primary\.line\.([1-6])(?:\.(classical|theme|meaning|dynamic|caution|reflection))?$/u.exec(evidenceId);
  const linePosition = evidenceItem?.linePosition ?? (lineMatch ? Number(lineMatch[1]) : undefined);

  if (source === "king_wen_use_line" || evidenceId === "primary.use_line") {
    const hexNum = evidenceItem?.hexagramNumber ?? primary?.number;
    if (hexNum === 1) {
      return { evidenceId, labelEn: "Use of Nine (All Lines Moving)", labelZh: "乾卦用九（六爻全动）" };
    }
    if (hexNum === 2) {
      return { evidenceId, labelEn: "Use of Six (All Lines Moving)", labelZh: "坤卦用六（六爻全动）" };
    }
    return { evidenceId, labelEn: "Use Line (All Lines Moving)", labelZh: "用爻总断（六爻全动）" };
  }

  if (linePosition !== undefined) {
    const subtype = lineMatch?.[2];
    if (source === "king_wen_line" || subtype === "classical" || subtype === undefined) {
      return {
        evidenceId,
        labelEn: `Changing Line ${linePosition} Classical Text`,
        labelZh: `第 ${linePosition} 动爻爻辞`,
      };
    }
    const lineLabels: Record<string, { en: string; zh: string }> = {
      line_theme: { en: `Changing Line ${linePosition} Theme`, zh: `第 ${linePosition} 动爻主题` },
      theme: { en: `Changing Line ${linePosition} Theme`, zh: `第 ${linePosition} 动爻主题` },
      line_meaning: { en: `Changing Line ${linePosition} Meaning`, zh: `第 ${linePosition} 动爻含义` },
      meaning: { en: `Changing Line ${linePosition} Meaning`, zh: `第 ${linePosition} 动爻含义` },
      line_dynamic: { en: `Changing Line ${linePosition} Dynamic`, zh: `第 ${linePosition} 动爻变化动态` },
      dynamic: { en: `Changing Line ${linePosition} Dynamic`, zh: `第 ${linePosition} 动爻变化动态` },
      line_caution: { en: `Changing Line ${linePosition} Caution`, zh: `第 ${linePosition} 动爻提醒` },
      caution: { en: `Changing Line ${linePosition} Caution`, zh: `第 ${linePosition} 动爻提醒` },
      line_reflection: { en: `Changing Line ${linePosition} Reflection`, zh: `第 ${linePosition} 动爻反思` },
      reflection: { en: `Changing Line ${linePosition} Reflection`, zh: `第 ${linePosition} 动爻反思` },
    };
    const matched = (source && lineLabels[source]) || (subtype && lineLabels[subtype]);
    if (matched) {
      return { evidenceId, labelEn: matched.en, labelZh: matched.zh };
    }
  }

  const staticKey = source ?? evidenceId;
  const primaryMap: Record<string, { en: string; zh: string }> = {
    king_wen_judgment: { en: `Primary Judgment${primarySuffixEn}`, zh: `本卦卦辞${primarySuffixZh}` },
    "primary.judgment": { en: `Primary Judgment${primarySuffixEn}`, zh: `本卦卦辞${primarySuffixZh}` },
    king_wen_image: { en: `Primary Image${primarySuffixEn}`, zh: `本卦象辞${primarySuffixZh}` },
    "primary.image": { en: `Primary Image${primarySuffixEn}`, zh: `本卦象辞${primarySuffixZh}` },
    interpretation_theme: { en: `Primary Core Theme${primarySuffixEn}`, zh: `本卦核心主题${primarySuffixZh}` },
    "primary.core_theme": { en: `Primary Core Theme${primarySuffixEn}`, zh: `本卦核心主题${primarySuffixZh}` },
    interpretation_meaning: { en: `Primary Core Meaning${primarySuffixEn}`, zh: `本卦核心含义${primarySuffixZh}` },
    "primary.core_meaning": { en: `Primary Core Meaning${primarySuffixEn}`, zh: `本卦核心含义${primarySuffixZh}` },
    interpretation_strength: { en: `Primary Strength${primarySuffixEn}`, zh: `本卦优势${primarySuffixZh}` },
    "primary.strength": { en: `Primary Strength${primarySuffixEn}`, zh: `本卦优势${primarySuffixZh}` },
    interpretation_challenge: { en: `Primary Challenge${primarySuffixEn}`, zh: `本卦挑战${primarySuffixZh}` },
    "primary.challenge": { en: `Primary Challenge${primarySuffixEn}`, zh: `本卦挑战${primarySuffixZh}` },
    interpretation_orientation: { en: `Primary Orientation${primarySuffixEn}`, zh: `本卦导向${primarySuffixZh}` },
    "primary.orientation": { en: `Primary Orientation${primarySuffixEn}`, zh: `本卦导向${primarySuffixZh}` },
    interpretation_structure: { en: `Primary Structure${primarySuffixEn}`, zh: `本卦结构${primarySuffixZh}` },
    "primary.structure": { en: `Primary Structure${primarySuffixEn}`, zh: `本卦结构${primarySuffixZh}` },
    interpretation_transition: { en: `Primary Transition${primarySuffixEn}`, zh: `本卦变化趋势${primarySuffixZh}` },
    "primary.transition": { en: `Primary Transition${primarySuffixEn}`, zh: `本卦变化趋势${primarySuffixZh}` },
    interpretation_stability: { en: `Primary Stability${primarySuffixEn}`, zh: `本卦守正要点${primarySuffixZh}` },
    "primary.stability": { en: `Primary Stability${primarySuffixEn}`, zh: `本卦守正要点${primarySuffixZh}` },
    relating_judgment: { en: `Relating Judgment${relatingSuffixEn}`, zh: `之卦卦辞${relatingSuffixZh}` },
    "relating.judgment": { en: `Relating Judgment${relatingSuffixEn}`, zh: `之卦卦辞${relatingSuffixZh}` },
    relating_image: { en: `Relating Image${relatingSuffixEn}`, zh: `之卦象辞${relatingSuffixZh}` },
    "relating.image": { en: `Relating Image${relatingSuffixEn}`, zh: `之卦象辞${relatingSuffixZh}` },
    relating_meaning: { en: `Relating Core Meaning${relatingSuffixEn}`, zh: `之卦核心含义${relatingSuffixZh}` },
    "relating.core_meaning": { en: `Relating Core Meaning${relatingSuffixEn}`, zh: `之卦核心含义${relatingSuffixZh}` },
  };

  const mapped = primaryMap[staticKey] ?? primaryMap[evidenceId];
  if (mapped) {
    return { evidenceId, labelEn: mapped.en, labelZh: mapped.zh };
  }

  return { evidenceId, labelEn: evidenceId, labelZh: evidenceId };
}

export function formatEvidenceReferences(
  references: ReadonlyArray<{ evidenceId: string }>,
  snapshot: StoredDeepReadingContextSnapshot | null = null,
): AiDeepReadingEvidenceRef[] {
  const seen = new Set<string>();
  const result: AiDeepReadingEvidenceRef[] = [];
  for (const { evidenceId } of references) {
    const trimmed = evidenceId.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(formatSingleEvidenceReference(trimmed, snapshot));
  }
  return result;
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
  const canonicalCastFacts = contextSnapshot
    ? buildCanonicalCastFacts(
        contextSnapshot.facts as Parameters<typeof buildCanonicalCastFacts>[0],
        contextSnapshot.knowledge,
      )
    : undefined;

  const active = activeReadingReportSchema.safeParse(report);
  if (active.success && contextSnapshot && isHistoricalDeepReadingSnapshot(contextSnapshot)
    && active.data.readingVariant !== contextSnapshot.facts.readingVariant) return null;
  if (active.success && contextSnapshot && isHistoricalDeepReadingSnapshot(contextSnapshot)
    && contextSnapshot.schemaVersion !== HISTORICAL_THREE_COIN_SNAPSHOT_VERSION) {
    const evidenceReferences = formatEvidenceReferences(active.data.interpretiveBasisReferences, contextSnapshot);
    return {
      schemaVersion: "ai-deep-reading-view-v1", sourceSchemaVersion: active.data.schemaVersion,
      coreLead: active.data.directAnswer, coreDetail: "", whyItems: [active.data.whyThisReading],
      changeItems: active.data.whatMattersMost, actionSignals: [],
      observeSignals: [active.data.uncertaintyAndBoundaries], nextSteps: active.data.whatToDoNext,
      disclaimer: active.data.disclaimer,
      evidenceIds: evidenceReferences.map(({ evidenceId }) => evidenceId),
      evidenceReferences,
      ...(canonicalCastFacts ? { canonicalCastFacts } : {}),
    };
  }
  if (active.success && contextSnapshot?.schemaVersion !== HISTORICAL_THREE_COIN_SNAPSHOT_VERSION) {
    const core = splitCoreAnswer(active.data.directAnswer);
    const evidenceReferences = formatEvidenceReferences(active.data.interpretiveBasisReferences, contextSnapshot);
    return {
      schemaVersion: "ai-deep-reading-view-v1",
      sourceSchemaVersion: active.data.schemaVersion,
      coreLead: core.lead,
      coreDetail: core.detail,
      whyItems: splitReadableSentences(active.data.whyThisReading),
      changeItems: compactUnique(active.data.whatMattersMost),
      actionSignals: [],
      observeSignals: splitReadableSentences(active.data.uncertaintyAndBoundaries),
      nextSteps: compactUnique(active.data.whatToDoNext),
      disclaimer: active.data.disclaimer,
      evidenceIds: evidenceReferences.map(({ evidenceId }) => evidenceId),
      evidenceReferences,
      ...(canonicalCastFacts ? { canonicalCastFacts } : {}),
    };
  }

  const historical = historicalDeepReadingReportSchema.safeParse(report);
  if (historical.success && contextSnapshot?.schemaVersion === HISTORICAL_THREE_COIN_SNAPSHOT_VERSION
    && historical.data.readingVariant === contextSnapshot.facts.readingVariant) {
    // Retain all v2 text/items, rather than truncating four tensions or five
    // signals to the current v3 three-item presentation limits.
    const evidenceReferences = formatEvidenceReferences(historical.data.interpretiveBasisReferences, contextSnapshot);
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
      evidenceIds: evidenceReferences.map(({ evidenceId }) => evidenceId),
      evidenceReferences,
      ...(canonicalCastFacts ? { canonicalCastFacts } : {}),
    };
  }

  return null;
}
