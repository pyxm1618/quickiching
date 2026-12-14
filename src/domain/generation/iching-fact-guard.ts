import { KING_WEN_HEXAGRAMS, TRIGRAM_BITS, type HexagramDef, type Trigram } from "@/domain/casting/hexagrams/king-wen";
import { CLASSICAL_SOURCE_TEXT } from "@/domain/public-reading/classical-source-data";
import { EDITORIAL_EN_RENDERINGS } from "@/domain/public-reading/editorial-en-renderings";
import type { DeterministicFacts } from "./schemas";
import type { DeepReadingKnowledgeBundle } from "./deep-reading-contract";

export type TrigramMeta = {
  key: Trigram;
  zh: string;
  natureZh: string;
  en: string;
  natureEn: string;
  natureAliasesEn: readonly string[];
};

export const TRIGRAM_META: Readonly<Record<Trigram, TrigramMeta>> = Object.freeze({
  qian: { key: "qian", zh: "乾", natureZh: "天", en: "Qian", natureEn: "Heaven", natureAliasesEn: ["heaven", "sky", "qian"] },
  dui: { key: "dui", zh: "兑", natureZh: "泽", en: "Dui", natureEn: "Lake", natureAliasesEn: ["lake", "marsh", "dui"] },
  li: { key: "li", zh: "离", natureZh: "火", en: "Li", natureEn: "Fire", natureAliasesEn: ["fire", "flame", "li"] },
  zhen: { key: "zhen", zh: "震", natureZh: "雷", en: "Zhen", natureEn: "Thunder", natureAliasesEn: ["thunder", "zhen"] },
  xun: { key: "xun", zh: "巽", natureZh: "风", en: "Xun", natureEn: "Wind", natureAliasesEn: ["wind", "wood", "xun"] },
  kan: { key: "kan", zh: "坎", natureZh: "水", en: "Kan", natureEn: "Water", natureAliasesEn: ["water", "spring", "rain", "abyss", "kan"] },
  gen: { key: "gen", zh: "艮", natureZh: "山", en: "Gen", natureEn: "Mountain", natureAliasesEn: ["mountain", "gen"] },
  kun: { key: "kun", zh: "坤", natureZh: "地", en: "Kun", natureEn: "Earth", natureAliasesEn: ["earth", "ground", "kun"] },
});

const HEXAGRAM_BY_NUMBER = new Map<number, HexagramDef>(KING_WEN_HEXAGRAMS.map((h) => [h.number, h]));

const CHINESE_NAME_TO_NUMBER = new Map<string, number>();
const ENGLISH_NAME_TO_NUMBER = new Map<string, number>();
const COMPOUND_FULLNAME_TO_NUMBER = new Map<string, number>();
const ZH_GREAT_IMAGE_HEAD_TO_NUMBERS = new Map<string, number[]>();

function normalizeEnName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

function extractZhGreatImageHead(imageText: string): string {
  const head = imageText.split(/[，,；;。]/u)[0]?.trim() ?? "";
  return head;
}

for (const hex of KING_WEN_HEXAGRAMS) {
  CHINESE_NAME_TO_NUMBER.set(hex.chineseName, hex.number);
  ENGLISH_NAME_TO_NUMBER.set(normalizeEnName(hex.englishName), hex.number);
  if (hex.upper !== hex.lower) {
    const fullName = `${TRIGRAM_META[hex.upper].natureZh}${TRIGRAM_META[hex.lower].natureZh}${hex.chineseName}`;
    COMPOUND_FULLNAME_TO_NUMBER.set(fullName, hex.number);
  }
  const classical = CLASSICAL_SOURCE_TEXT[hex.number];
  if (classical) {
    const head = extractZhGreatImageHead(classical.image);
    if (head.length >= 4) {
      const existing = ZH_GREAT_IMAGE_HEAD_TO_NUMBERS.get(head) ?? [];
      existing.push(hex.number);
      ZH_GREAT_IMAGE_HEAD_TO_NUMBERS.set(head, existing);
    }
  }
}

export type CanonicalHexagramSummary = {
  number: number;
  chineseName: string;
  englishName: string;
  compoundNameZh: string;
  upperTrigram: TrigramMeta;
  lowerTrigram: TrigramMeta;
  judgmentZh: string;
  judgmentEn: string;
  imageZh: string;
  imageEn: string;
};

export type CanonicalChangingLineFact = {
  position: number;
  lineValue: 6 | 9;
  polarity: "yin" | "yang";
  lineLabelZh: string;
  lineLabelEn: string;
  classicalTextZh: string;
  classicalTextEn: string;
};

export type CanonicalUseLineFact = {
  labelZh: "用九" | "用六";
  labelEn: string;
  textZh: string;
  textEn: string;
};

export type CanonicalCastFacts = {
  primary: CanonicalHexagramSummary;
  relating: CanonicalHexagramSummary | null;
  movingLinePositions: readonly number[];
  readingVariant: DeterministicFacts["readingVariant"];
  changingLines: readonly CanonicalChangingLineFact[];
  useLine: CanonicalUseLineFact | null;
};

export type CanonicalFactRefViolation = {
  field: string;
  code: "UNKNOWN_FACT_REF" | "UNCLOSED_FACT_REF" | "FORBIDDEN_FACT_REF_SCOPE";
  token: string;
  message: string;
};

export type IchingFactViolation = {
  field: string;
  rule: "R1_GREAT_IMAGE" | "R1_TRIGRAM_ORIENTATION" | "R2_LINE_POLARITY" | "R2_USE_LINE" | "R3_MOVING_LINES" | "R4_HEXAGRAM_IDENTITY" | "R5_LINE_TEXT" | "R5_CLASSICAL_QUOTE" | "R6_FOREIGN_COMPOUND";
  code: string;
  excerpt: string;
  message: string;
};

export type DeepReadingProseFields = {
  directAnswer: string;
  whyThisReading: string;
  whatMattersMost: string[];
  whatToDoNext: string[];
  uncertaintyAndBoundaries: string;
  disclaimer: string;
};

function classicalLineLabelFor(position: number, isYang: boolean): string {
  const yinYang = isYang ? "九" : "六";
  if (position === 1) return `初${yinYang}`;
  if (position === 6) return `上${yinYang}`;
  const posWord = ["", "", "二", "三", "四", "五"][position] ?? String(position);
  return `${yinYang}${posWord}`;
}

function linePolaritiesForHexagram(hexagramNumber: number): readonly ("yin" | "yang")[] {
  const def = HEXAGRAM_BY_NUMBER.get(hexagramNumber);
  if (!def) throw new Error(`UNKNOWN_HEXAGRAM_NUMBER: ${hexagramNumber}`);
  const lowerBits = TRIGRAM_BITS[def.lower];
  const upperBits = TRIGRAM_BITS[def.upper];
  const sixBits = (upperBits << 3) | lowerBits;
  return [0, 1, 2, 3, 4, 5].map((idx) => ((sixBits & (1 << idx)) !== 0 ? "yang" : "yin"));
}

function buildHexagramSummary(
  hexagramNumber: number,
  snapshotOverride?: { name?: string; chineseName?: string; judgment?: string; image?: string } | null,
): CanonicalHexagramSummary {
  const def = HEXAGRAM_BY_NUMBER.get(hexagramNumber);
  const classical = CLASSICAL_SOURCE_TEXT[hexagramNumber];
  const editorialEn = EDITORIAL_EN_RENDERINGS[hexagramNumber];
  if (!def || !classical || !editorialEn) {
    throw new Error(`CANONICAL_HEXAGRAM_DATA_MISSING: ${hexagramNumber}`);
  }
  const upper = TRIGRAM_META[def.upper];
  const lower = TRIGRAM_META[def.lower];
  const chineseName = snapshotOverride?.chineseName?.trim() || def.chineseName;
  const englishName = snapshotOverride?.name?.trim() || def.englishName;
  const compoundNameZh = def.upper === def.lower
    ? `${chineseName}为${upper.natureZh}`
    : `${upper.natureZh}${lower.natureZh}${chineseName}`;

  return {
    number: def.number,
    chineseName,
    englishName,
    compoundNameZh,
    upperTrigram: upper,
    lowerTrigram: lower,
    judgmentZh: snapshotOverride?.judgment?.trim() || classical.judgment,
    judgmentEn: editorialEn.judgment,
    imageZh: snapshotOverride?.image?.trim() || classical.image,
    imageEn: editorialEn.image,
  };
}

export function buildCanonicalCastFacts(
  facts: DeterministicFacts,
  knowledge?: DeepReadingKnowledgeBundle | null,
): CanonicalCastFacts {
  const primary = buildHexagramSummary(facts.primaryHexagramNumber, knowledge?.primary ?? null);
  const relating = facts.relatingHexagramNumber === null
    ? null
    : buildHexagramSummary(facts.relatingHexagramNumber, knowledge?.relating ?? null);

  const classicalPrimary = CLASSICAL_SOURCE_TEXT[facts.primaryHexagramNumber];
  const editorialPrimary = EDITORIAL_EN_RENDERINGS[facts.primaryHexagramNumber];
  const snapshotLinesByPos = new Map(
    (knowledge?.changingLines ?? []).map((line) => [line.position, line]),
  );

  const changingLines: CanonicalChangingLineFact[] = facts.movingLinePositions.map((position) => {
    const rawValue = facts.lineValuesBottomUp[position - 1];
    const lineValue: 6 | 9 = rawValue === 9 ? 9 : 6;
    const isYang = lineValue === 9;
    const classicalLine = classicalPrimary.lines[position - 1];
    const snapshotLine = snapshotLinesByPos.get(position);
    const editorialLine = editorialPrimary.lines[position - 1];
    return {
      position,
      lineValue,
      polarity: isYang ? "yang" : "yin",
      lineLabelZh: classicalLine?.label || classicalLineLabelFor(position, isYang),
      lineLabelEn: `Line ${position} (${isYang ? "Nine / Yang" : "Six / Yin"})`,
      classicalTextZh: snapshotLine?.classicalText?.trim() || classicalLine?.text || "",
      classicalTextEn: editorialLine || "",
    };
  });

  let useLine: CanonicalUseLineFact | null = null;
  if (facts.readingVariant === "all_lines_moving" && classicalPrimary.useLine) {
    useLine = {
      labelZh: classicalPrimary.useLine.label,
      labelEn: classicalPrimary.useLine.label === "用九" ? "Use of Nine" : "Use of Six",
      textZh: classicalPrimary.useLine.text,
      textEn: editorialPrimary.useLine ?? "",
    };
  }

  return {
    primary,
    relating,
    movingLinePositions: [...facts.movingLinePositions],
    readingVariant: facts.readingVariant,
    changingLines,
    useLine,
  };
}

/**
 * Controlled program-filled fact reference map (`[[fact:<id>]]`).
 * Program owns objective hexagram names, trigrams, Great Image, line labels (六九),
 * and classical line texts; the LLM focuses on personalized interpretation.
 */
export function buildCanonicalFactRefs(
  facts: DeterministicFacts,
  knowledge: DeepReadingKnowledgeBundle | null | undefined,
  locale: "en" | "zh-Hans",
): Record<string, string> {
  const canonical = buildCanonicalCastFacts(facts, knowledge);
  const isZh = locale === "zh-Hans";
  const p = canonical.primary;
  const refs: Record<string, string> = isZh
    ? {
        "primary.name": `${p.chineseName}卦`,
        "primary.full_name": `第${p.number}卦${p.chineseName}（${p.compoundNameZh}）`,
        "primary.upper_trigram": `${p.upperTrigram.zh}（${p.upperTrigram.natureZh}）`,
        "primary.lower_trigram": `${p.lowerTrigram.zh}（${p.lowerTrigram.natureZh}）`,
        "primary.trigrams": `上${p.upperTrigram.zh}（${p.upperTrigram.natureZh}）下${p.lowerTrigram.zh}（${p.lowerTrigram.natureZh}）`,
        "primary.judgment": p.judgmentZh,
        "primary.image": p.imageZh,
        "moving_lines.summary": canonical.changingLines.length === 0
          ? "无动爻"
          : canonical.changingLines.map((l) => `第${l.position}爻（${l.lineLabelZh}）`).join("、"),
      }
    : {
        "primary.name": p.englishName,
        "primary.full_name": `Hexagram ${p.number}, ${p.englishName}`,
        "primary.upper_trigram": `${p.upperTrigram.en} (${p.upperTrigram.natureEn})`,
        "primary.lower_trigram": `${p.lowerTrigram.en} (${p.lowerTrigram.natureEn})`,
        "primary.trigrams": `upper ${p.upperTrigram.en} (${p.upperTrigram.natureEn}), lower ${p.lowerTrigram.en} (${p.lowerTrigram.natureEn})`,
        "primary.judgment": p.judgmentEn,
        "primary.image": p.imageEn,
        "moving_lines.summary": canonical.changingLines.length === 0
          ? "no changing lines"
          : `Lines ${canonical.changingLines.map((l) => l.position).join(", ")}`,
      };

  for (const line of canonical.changingLines) {
    refs[`primary.line.${line.position}.label`] = isZh ? line.lineLabelZh : line.lineLabelEn;
    refs[`primary.line.${line.position}.text`] = isZh ? line.classicalTextZh : line.classicalTextEn;
  }

  if (canonical.useLine) {
    refs["primary.use_line.label"] = isZh ? canonical.useLine.labelZh : canonical.useLine.labelEn;
    refs["primary.use_line.text"] = isZh ? canonical.useLine.textZh : canonical.useLine.textEn;
  }

  if (canonical.relating) {
    const r = canonical.relating;
    if (isZh) {
      refs["relating.name"] = `${r.chineseName}卦`;
      refs["relating.full_name"] = `第${r.number}卦${r.chineseName}（${r.compoundNameZh}）`;
      refs["relating.upper_trigram"] = `${r.upperTrigram.zh}（${r.upperTrigram.natureZh}）`;
      refs["relating.lower_trigram"] = `${r.lowerTrigram.zh}（${r.lowerTrigram.natureZh}）`;
      refs["relating.trigrams"] = `上${r.upperTrigram.zh}（${r.upperTrigram.natureZh}）下${r.lowerTrigram.zh}（${r.lowerTrigram.natureZh}）`;
      refs["relating.judgment"] = r.judgmentZh;
      refs["relating.image"] = r.imageZh;
    } else {
      refs["relating.name"] = r.englishName;
      refs["relating.full_name"] = `Hexagram ${r.number}, ${r.englishName}`;
      refs["relating.upper_trigram"] = `${r.upperTrigram.en} (${r.upperTrigram.natureEn})`;
      refs["relating.lower_trigram"] = `${r.lowerTrigram.en} (${r.lowerTrigram.natureEn})`;
      refs["relating.trigrams"] = `upper ${r.upperTrigram.en} (${r.upperTrigram.natureEn}), lower ${r.lowerTrigram.en} (${r.lowerTrigram.natureEn})`;
      refs["relating.judgment"] = r.judgmentEn;
      refs["relating.image"] = r.imageEn;
    }
  }

  return refs;
}

const FACT_REF_TOKEN_RE = /\[\[fact:([a-z0-9._-]+)\]\]/g;
const LEFTOVER_FACT_REF_RE = /\[\[fact:?[^\]]*$/u;
const ANY_FACT_MARKER_RE = /\[\[fact:/u;

export function resolveCanonicalFactRefs<T extends DeepReadingProseFields>(
  report: T,
  facts: DeterministicFacts,
  knowledge: DeepReadingKnowledgeBundle | null | undefined,
  locale: "en" | "zh-Hans",
): { valid: boolean; resolved: T; violations: CanonicalFactRefViolation[]; resolvedCount: number } {
  const table = buildCanonicalFactRefs(facts, knowledge, locale);
  const violations: CanonicalFactRefViolation[] = [];
  let resolvedCount = 0;

  const resolveText = (value: string, field: string): string => {
    const replaced = value.replace(FACT_REF_TOKEN_RE, (fullMatch, id: string) => {
      if (Object.prototype.hasOwnProperty.call(table, id)) {
        resolvedCount += 1;
        return table[id]!;
      }
      const isForbiddenScope = (id.startsWith("relating.") && facts.relatingHexagramNumber === null)
        || /^primary\.line\.[1-6]\./.test(id)
        || id.startsWith("primary.use_line.");
      violations.push({
        field,
        code: isForbiddenScope ? "FORBIDDEN_FACT_REF_SCOPE" : "UNKNOWN_FACT_REF",
        token: fullMatch,
        message: isForbiddenScope
          ? `Fact reference ${fullMatch} is not valid for this cast's active lines/relating hexagram.`
          : `Unknown fact reference ${fullMatch}.`,
      });
      return fullMatch;
    });
    if (LEFTOVER_FACT_REF_RE.test(replaced) || ANY_FACT_MARKER_RE.test(replaced)) {
      if (!violations.some((v) => v.field === field)) {
        violations.push({
          field,
          code: "UNCLOSED_FACT_REF",
          token: "[[fact:...",
          message: `Malformed or unclosed [[fact:...]] token in ${field}.`,
        });
      }
    }
    return replaced;
  };

  const resolved: T = {
    ...report,
    directAnswer: resolveText(report.directAnswer, "directAnswer"),
    whyThisReading: resolveText(report.whyThisReading, "whyThisReading"),
    whatMattersMost: report.whatMattersMost.map((item, idx) => resolveText(item, `whatMattersMost.${idx}`)),
    whatToDoNext: report.whatToDoNext.map((item, idx) => resolveText(item, `whatToDoNext.${idx}`)),
    uncertaintyAndBoundaries: resolveText(report.uncertaintyAndBoundaries, "uncertaintyAndBoundaries"),
    disclaimer: resolveText(report.disclaimer, "disclaimer"),
  };

  return { valid: violations.length === 0, resolved, violations, resolvedCount };
}

// ---------------------------------------------------------------------------
// R1–R6 Deterministic Supplementary Prose Guard
// Note: This guard is a supplementary deterministic defense after controlled
// [[fact:...]] references. Finite lexical/structural rules cannot guarantee
// semantic accuracy of arbitrary paraphrased prose; subtle interpretive errors
// are additionally mitigated by GPT-6.2 Sol Medium + DeepSeek Flash High review.
// ---------------------------------------------------------------------------

const ZH_TRIGRAM_CHAR_TO_KEY: Readonly<Record<string, Trigram>> = {
  乾: "qian", 天: "qian",
  兑: "dui", 泽: "dui",
  离: "li", 火: "li",
  震: "zhen", 雷: "zhen",
  巽: "xun", 风: "xun",
  坎: "kan", 水: "kan",
  艮: "gen", 山: "gen",
  坤: "kun", 地: "kun",
};

const EN_TRIGRAM_WORD_TO_KEY: Readonly<Record<string, Trigram>> = {
  qian: "qian", heaven: "qian", sky: "qian",
  dui: "dui", lake: "dui", marsh: "dui",
  li: "li", fire: "li", flame: "li",
  zhen: "zhen", thunder: "zhen",
  xun: "xun", wind: "xun", wood: "xun",
  kan: "kan", water: "kan", spring: "kan", rain: "kan",
  gen: "gen", mountain: "gen",
  kun: "kun", earth: "kun", ground: "kun",
};

const ZH_DIGIT_MAP: Readonly<Record<string, number>> = {
  "1": 1, "2": 2, "3": 3, "4": 4, "5": 5, "6": 6,
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 初: 1, 上: 6,
};

const ZH_LINE_LABELS = new Map<string, { position: number; polarity: "yin" | "yang" }>([
  ["初六", { position: 1, polarity: "yin" }],
  ["初九", { position: 1, polarity: "yang" }],
  ["六二", { position: 2, polarity: "yin" }],
  ["九二", { position: 2, polarity: "yang" }],
  ["六三", { position: 3, polarity: "yin" }],
  ["九三", { position: 3, polarity: "yang" }],
  ["六四", { position: 4, polarity: "yin" }],
  ["九四", { position: 4, polarity: "yang" }],
  ["六五", { position: 5, polarity: "yin" }],
  ["九五", { position: 5, polarity: "yang" }],
  ["上六", { position: 6, polarity: "yin" }],
  ["上九", { position: 6, polarity: "yang" }],
]);

const ZH_NEGATION_OR_CONTRAST_RE = /(?:并非|不是指|不是|而不是|而非|不同于|区别于|免于误作|切勿误作|不可误作|误写为|误作|没有|并无|无)$/u;
const EN_NEGATION_OR_CONTRAST_RE = /\b(?:not|isn't|is not|rather than|instead of|unlike|not to be confused with|no|without|never)\s+(?:a\s+|an\s+|the\s+)?$/i;

const ZH_RELATING_CONTEXT_RE = /(?:之卦|变卦|变为|转变为|化为)/u;
const ZH_PRIMARY_CONTEXT_RE = /(?:本卦|主卦|原卦)/u;
const EN_RELATING_CONTEXT_RE = /\b(?:relating\s+hexagram|changing\s+hexagram|transforms?\s+into|changes?\s+to)\b/i;
const EN_PRIMARY_CONTEXT_RE = /\b(?:primary\s+hexagram|original\s+hexagram)\b/i;

function clausePrefix(text: string, index: number, maxChars = 48): string {
  const start = Math.max(0, index - maxChars);
  const raw = text.slice(start, index);
  const lastBreak = Math.max(
    raw.lastIndexOf("。"),
    raw.lastIndexOf("；"),
    raw.lastIndexOf("\n"),
    raw.lastIndexOf(". "),
    raw.lastIndexOf("! "),
    raw.lastIndexOf("? "),
  );
  return lastBreak >= 0 ? raw.slice(lastBreak + 1) : raw;
}

function immediatePrefix(text: string, index: number, maxChars = 24): string {
  const start = Math.max(0, index - maxChars);
  const raw = text.slice(start, index);
  const lastBreak = Math.max(
    raw.lastIndexOf("。"),
    raw.lastIndexOf("，"),
    raw.lastIndexOf("；"),
    raw.lastIndexOf("\n"),
    raw.lastIndexOf(". "),
    raw.lastIndexOf(", "),
    raw.lastIndexOf("; "),
  );
  return (lastBreak >= 0 ? raw.slice(lastBreak + 1) : raw).trim();
}

function isNegatedOrContrasted(text: string, index: number): boolean {
  const prefix = immediatePrefix(text, index, 32);
  if (ZH_NEGATION_OR_CONTRAST_RE.test(prefix) || EN_NEGATION_OR_CONTRAST_RE.test(`${prefix} `)) {
    return true;
  }
  // Also allow explicit contrast like "不像第27卦那样" / "unlike Hexagram 27"
  if (/(?:不同于|区别于|不同于.*的|不像|而非|而不是|并非)[^，。；\n]{0,12}$/u.test(prefix)) return true;
  if (/\b(?:unlike|rather than|instead of|contrast(?:ed|ing)? with|different from)\b[^.,;\n]{0,24}$/i.test(prefix)) return true;
  return false;
}

function resolveClauseOwner(
  text: string,
  index: number,
  hasRelating: boolean,
): "primary" | "relating" {
  if (!hasRelating) return "primary";
  const prefix = clausePrefix(text, index, 90);
  const zhRelIdx = Math.max(prefix.lastIndexOf("之卦"), prefix.lastIndexOf("变卦"), prefix.lastIndexOf("变为"), prefix.lastIndexOf("化为"));
  const zhPriIdx = Math.max(prefix.lastIndexOf("本卦"), prefix.lastIndexOf("主卦"), prefix.lastIndexOf("原卦"));
  if (zhRelIdx > zhPriIdx && zhRelIdx >= 0) return "relating";
  if (zhPriIdx > zhRelIdx && zhPriIdx >= 0) return "primary";

  const enRelMatches = [...prefix.matchAll(new RegExp(EN_RELATING_CONTEXT_RE.source, "gi"))];
  const enPriMatches = [...prefix.matchAll(new RegExp(EN_PRIMARY_CONTEXT_RE.source, "gi"))];
  const enRelIdx = enRelMatches.length ? (enRelMatches.at(-1)!.index ?? -1) : -1;
  const enPriIdx = enPriMatches.length ? (enPriMatches.at(-1)!.index ?? -1) : -1;
  if (enRelIdx > enPriIdx && enRelIdx >= 0) return "relating";
  return "primary";
}

function normalizeClassicalZh(text: string): string {
  return text.replace(/[\s，,。；;：:！？!?“”‘’「」『』（）()…·—–-]/gu, "");
}

function enContentTokens(text: string): Set<string> {
  const STOP = new Set([
    "the", "a", "an", "and", "or", "of", "to", "in", "on", "at", "is", "are", "be", "it",
    "its", "for", "with", "that", "this", "from", "by", "as", "not", "no", "you", "your",
    "one", "but", "if", "when", "will", "may", "can", "do", "does", "there", "has", "have",
  ]);
  const words = text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !STOP.has(w));
  return new Set(words);
}

function tokenOverlapRatio(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let hits = 0;
  for (const t of a) if (b.has(t)) hits += 1;
  return hits / Math.min(a.size, b.size);
}

function matchHexagramNameEn(candidate: string): number | null {
  const norm = normalizeEnName(candidate);
  if (!norm) return null;
  if (ENGLISH_NAME_TO_NUMBER.has(norm)) return ENGLISH_NAME_TO_NUMBER.get(norm)!;
  // Longest prefix match among official 64 English names
  let bestNum: number | null = null;
  let bestLen = 0;
  for (const [name, num] of ENGLISH_NAME_TO_NUMBER.entries()) {
    if ((norm === name || norm.startsWith(`${name} `)) && name.length > bestLen) {
      bestNum = num;
      bestLen = name.length;
    }
  }
  return bestNum;
}

function matchHexagramNameZh(candidate: string): number | null {
  const cleaned = candidate.replace(/卦$/u, "").trim();
  if (!cleaned) return null;
  if (CHINESE_NAME_TO_NUMBER.has(cleaned)) return CHINESE_NAME_TO_NUMBER.get(cleaned)!;
  if (COMPOUND_FULLNAME_TO_NUMBER.has(cleaned)) return COMPOUND_FULLNAME_TO_NUMBER.get(cleaned)!;
  // Prefix match for 2-char hexagram names first, then 1-char
  for (const len of [2, 1]) {
    if (cleaned.length >= len) {
      const prefix = cleaned.slice(0, len);
      if (CHINESE_NAME_TO_NUMBER.has(prefix)) return CHINESE_NAME_TO_NUMBER.get(prefix)!;
    }
  }
  return null;
}

/**
 * Supplementary deterministic I Ching factual consistency validator across all 6 prose fields
 * (including `disclaimer`). Never exempts factual contradictions because of user question text.
 */
export function validateDeepReadingIchingFacts(
  report: DeepReadingProseFields,
  facts: DeterministicFacts,
  knowledge: DeepReadingKnowledgeBundle | null | undefined,
  _locale: "en" | "zh-Hans",
): { valid: boolean; violations: IchingFactViolation[] } {
  const canonical = buildCanonicalCastFacts(facts, knowledge);
  const primary = canonical.primary;
  const relating = canonical.relating;
  const primaryPolarities = facts.lineValuesBottomUp.map((v) => (v === 7 || v === 9 ? "yang" : "yin"));
  const relatingPolarities = relating ? linePolaritiesForHexagram(relating.number) : null;
  const primaryClassical = CLASSICAL_SOURCE_TEXT[primary.number];
  const primaryEditorialEn = EDITORIAL_EN_RENDERINGS[primary.number];
  const primaryHeadZh = extractZhGreatImageHead(primary.imageZh);
  const relatingHeadZh = relating ? extractZhGreatImageHead(relating.imageZh) : null;

  const violations: IchingFactViolation[] = [];
  const seen = new Set<string>();
  const addViolation = (v: IchingFactViolation) => {
    const key = `${v.field}|${v.code}|${v.excerpt}`;
    if (seen.has(key)) return;
    seen.add(key);
    violations.push(v);
  };

  const fields: Array<{ field: string; text: string }> = [
    { field: "directAnswer", text: report.directAnswer },
    { field: "whyThisReading", text: report.whyThisReading },
    ...report.whatMattersMost.map((text, idx) => ({ field: `whatMattersMost.${idx}`, text })),
    ...report.whatToDoNext.map((text, idx) => ({ field: `whatToDoNext.${idx}`, text })),
    { field: "uncertaintyAndBoundaries", text: report.uncertaintyAndBoundaries },
    { field: "disclaimer", text: report.disclaimer },
  ];

  for (const { field, text } of fields) {
    if (!text) continue;

    // ------------------------------------------------------------------
    // R4. Explicit Primary / Relating Hexagram identity (ZH & EN)
    // ------------------------------------------------------------------
    for (const m of text.matchAll(/(?:本卦|主卦|原卦)[为是：:\s]*(?:第(\d{1,2})卦)?[·\s（(]*([\u4e00-\u9fff]{1,4})?/gu)) {
      const idx = m.index ?? 0;
      if (isNegatedOrContrasted(text, idx)) continue;
      const num = m[1] ? Number(m[1]) : null;
      const rawName = (m[2] ?? "").replace(/^(?:为|是|乃|即)/u, "");
      if (num !== null && num !== primary.number) {
        addViolation({
          field, rule: "R4_HEXAGRAM_IDENTITY", code: "PRIMARY_NUMBER_MISMATCH", excerpt: m[0],
          message: `Stated primary hexagram #${num}, but sealed primary hexagram is #${primary.number} (${primary.chineseName}).`,
        });
      }
      if (rawName && !/^(?:卦辞|象辞|大象|结构|核心|动爻|本身|描述|提示|指出|代表|说明|与|和|的|中|在|无|有)/u.test(rawName)) {
        const matchedNum = matchHexagramNameZh(rawName);
        if (matchedNum !== null && matchedNum !== primary.number) {
          addViolation({
            field, rule: "R4_HEXAGRAM_IDENTITY", code: "PRIMARY_NAME_MISMATCH", excerpt: m[0],
            message: `Stated primary hexagram "${rawName}" (#${matchedNum}), but sealed primary hexagram is #${primary.number} (${primary.chineseName}).`,
          });
        }
      }
    }

    for (const m of text.matchAll(/(?:之卦|变卦)[为是：:\s]*(?:第(\d{1,2})卦)?[·\s（(]*([\u4e00-\u9fff]{1,4})?/gu)) {
      const idx = m.index ?? 0;
      if (isNegatedOrContrasted(text, idx)) continue;
      const num = m[1] ? Number(m[1]) : null;
      const rawName = (m[2] ?? "").replace(/^(?:为|是|乃|即)/u, "");
      if (!relating) {
        if (num !== null || (rawName && !/^(?:无|没有|不存在|为空)/u.test(rawName) && matchHexagramNameZh(rawName) !== null)) {
          addViolation({
            field, rule: "R3_MOVING_LINES", code: "STILL_HEXAGRAM_RELATING_HALLUCINATION", excerpt: m[0],
            message: `Still hexagram has no relating hexagram, yet prose claims "${m[0]}".`,
          });
        }
        continue;
      }
      if (num !== null && num !== relating.number) {
        addViolation({
          field, rule: "R4_HEXAGRAM_IDENTITY", code: "RELATING_NUMBER_MISMATCH", excerpt: m[0],
          message: `Stated relating hexagram #${num}, but sealed relating hexagram is #${relating.number} (${relating.chineseName}).`,
        });
      }
      if (rawName && !/^(?:卦辞|象辞|大象|结构|核心|本身|描述|提示|指出|代表|说明|把|将|与|和|的|中|在|无|有)/u.test(rawName)) {
        const matchedNum = matchHexagramNameZh(rawName);
        if (matchedNum !== null && matchedNum !== relating.number) {
          addViolation({
            field, rule: "R4_HEXAGRAM_IDENTITY", code: "RELATING_NAME_MISMATCH", excerpt: m[0],
            message: `Stated relating hexagram "${rawName}" (#${matchedNum}), but sealed relating hexagram is #${relating.number} (${relating.chineseName}).`,
          });
        }
      }
    }

    // English primary / relating identity
    for (const m of text.matchAll(/\bprimary\s+hexagram\s+(?:is\s+)?(?:hexagram\s+)?(\d{1,2})?[\s,:·(]*([A-Z][A-Za-z' -]{1,36})?/gi)) {
      const idx = m.index ?? 0;
      if (isNegatedOrContrasted(text, idx)) continue;
      const num = m[1] ? Number(m[1]) : null;
      const nameStr = m[2]?.trim() ?? "";
      if (num !== null && num !== primary.number) {
        addViolation({
          field, rule: "R4_HEXAGRAM_IDENTITY", code: "PRIMARY_NUMBER_MISMATCH", excerpt: m[0].trim(),
          message: `Stated primary hexagram #${num}, but sealed primary is #${primary.number} (${primary.englishName}).`,
        });
      }
      const matchedNum = matchHexagramNameEn(nameStr);
      if (matchedNum !== null && matchedNum !== primary.number) {
        addViolation({
          field, rule: "R4_HEXAGRAM_IDENTITY", code: "PRIMARY_NAME_MISMATCH", excerpt: m[0].trim(),
          message: `Stated primary hexagram "${nameStr}" (#${matchedNum}), but sealed primary is #${primary.number} (${primary.englishName}).`,
        });
      }
    }

    for (const m of text.matchAll(/\brelating\s+hexagram\s+(?:is\s+)?(?:hexagram\s+)?(\d{1,2})?[\s,:·(]*([A-Z][A-Za-z' -]{1,36})?/gi)) {
      const idx = m.index ?? 0;
      if (isNegatedOrContrasted(text, idx)) continue;
      const num = m[1] ? Number(m[1]) : null;
      const nameStr = m[2]?.trim() ?? "";
      const matchedNum = matchHexagramNameEn(nameStr);
      if (!relating) {
        if (num !== null || matchedNum !== null) {
          addViolation({
            field, rule: "R3_MOVING_LINES", code: "STILL_HEXAGRAM_RELATING_HALLUCINATION", excerpt: m[0].trim(),
            message: `Still hexagram has no relating hexagram, yet prose claims "${m[0].trim()}".`,
          });
        }
        continue;
      }
      if (num !== null && num !== relating.number) {
        addViolation({
          field, rule: "R4_HEXAGRAM_IDENTITY", code: "RELATING_NUMBER_MISMATCH", excerpt: m[0].trim(),
          message: `Stated relating hexagram #${num}, but sealed relating is #${relating.number} (${relating.englishName}).`,
        });
      }
      if (matchedNum !== null && matchedNum !== relating.number) {
        addViolation({
          field, rule: "R4_HEXAGRAM_IDENTITY", code: "RELATING_NAME_MISMATCH", excerpt: m[0].trim(),
          message: `Stated relating hexagram "${nameStr}" (#${matchedNum}), but sealed relating is #${relating.number} (${relating.englishName}).`,
        });
      }
    }

    // Standalone "第N卦X" / "Hexagram N, X" consistency
    for (const m of text.matchAll(/第(\d{1,2})卦[·\s（(]*([\u4e00-\u9fff]{1,3})?/gu)) {
      const idx = m.index ?? 0;
      if (isNegatedOrContrasted(text, idx)) continue;
      const num = Number(m[1]);
      if (num < 1 || num > 64) continue;
      const allowedNums = relating ? [primary.number, relating.number] : [primary.number];
      if (!allowedNums.includes(num)) {
        addViolation({
          field, rule: "R4_HEXAGRAM_IDENTITY", code: "FOREIGN_HEXAGRAM_NUMBER", excerpt: m[0],
          message: `Cited Hexagram #${num}, which is neither primary (#${primary.number}) nor relating${relating ? ` (#${relating.number})` : ""}.`,
        });
        continue;
      }
      const rawName = (m[2] ?? "").trim();
      const matchedNameNum = rawName ? matchHexagramNameZh(rawName) : null;
      if (matchedNameNum !== null && matchedNameNum !== num) {
        addViolation({
          field, rule: "R4_HEXAGRAM_IDENTITY", code: "HEXAGRAM_NUMBER_NAME_MISMATCH", excerpt: m[0],
          message: `Hexagram #${num} paired with mismatched name "${rawName}" (#${matchedNameNum}).`,
        });
      }
    }

    for (const m of text.matchAll(/\bHexagram\s+(\d{1,2})(?:[\s,:·(]+([A-Z][A-Za-z' -]{1,32}))?/g)) {
      const idx = m.index ?? 0;
      if (isNegatedOrContrasted(text, idx)) continue;
      const num = Number(m[1]);
      if (num < 1 || num > 64) continue;
      const allowedNums = relating ? [primary.number, relating.number] : [primary.number];
      if (!allowedNums.includes(num)) {
        addViolation({
          field, rule: "R4_HEXAGRAM_IDENTITY", code: "FOREIGN_HEXAGRAM_NUMBER", excerpt: m[0].trim(),
          message: `Cited Hexagram ${num}, which is neither primary (#${primary.number}) nor relating.`,
        });
        continue;
      }
      const matchedNameNum = m[2] ? matchHexagramNameEn(m[2]) : null;
      if (matchedNameNum !== null && matchedNameNum !== num) {
        addViolation({
          field, rule: "R4_HEXAGRAM_IDENTITY", code: "HEXAGRAM_NUMBER_NAME_MISMATCH", excerpt: m[0].trim(),
          message: `Hexagram ${num} paired with mismatched name "${m[2]?.trim()}".`,
        });
      }
    }

    // ------------------------------------------------------------------
    // R1. Upper / Lower Trigram orientation & Great Image checks (ZH & EN)
    // ------------------------------------------------------------------
    for (const m of text.matchAll(/(上|下)卦[为是：:\s]*([乾坤震巽坎离艮兑天地雷风水火山泽])/gu)) {
      const idx = m.index ?? 0;
      if (isNegatedOrContrasted(text, idx)) continue;
      const owner = resolveClauseOwner(text, idx, Boolean(relating));
      const targetHex = owner === "relating" && relating ? relating : primary;
      const expected = m[1] === "上" ? targetHex.upperTrigram.key : targetHex.lowerTrigram.key;
      const actual = ZH_TRIGRAM_CHAR_TO_KEY[m[2]!];
      if (actual && actual !== expected) {
        addViolation({
          field, rule: "R1_TRIGRAM_ORIENTATION", code: "TRIGRAM_POSITION_MISMATCH", excerpt: m[0],
          message: `${owner} hexagram #${targetHex.number} (${targetHex.chineseName}) has ${m[1]}卦=${TRIGRAM_META[expected].zh}（${TRIGRAM_META[expected].natureZh}）, not ${m[2]}.`,
        });
      }
    }

    for (const m of text.matchAll(/上([乾坤震巽坎离艮兑])下([乾坤震巽坎离艮兑])/gu)) {
      const idx = m.index ?? 0;
      if (isNegatedOrContrasted(text, idx)) continue;
      const owner = resolveClauseOwner(text, idx, Boolean(relating));
      const targetHex = owner === "relating" && relating ? relating : primary;
      const actualUpper = ZH_TRIGRAM_CHAR_TO_KEY[m[1]!];
      const actualLower = ZH_TRIGRAM_CHAR_TO_KEY[m[2]!];
      if (actualUpper !== targetHex.upperTrigram.key || actualLower !== targetHex.lowerTrigram.key) {
        addViolation({
          field, rule: "R1_TRIGRAM_ORIENTATION", code: "TRIGRAM_ORIENTATION_MISMATCH", excerpt: m[0],
          message: `${owner} hexagram #${targetHex.number} is 上${targetHex.upperTrigram.zh}下${targetHex.lowerTrigram.zh}, not ${m[0]}.`,
        });
      }
    }

    for (const m of text.matchAll(/\b(upper|lower)\s+trigram\s+(?:is\s+)?(Qian|Dui|Li|Zhen|Xun|Kan|Gen|Kun|Heaven|Lake|Marsh|Fire|Thunder|Wind|Water|Mountain|Earth)\b/gi)) {
      const idx = m.index ?? 0;
      if (isNegatedOrContrasted(text, idx)) continue;
      const owner = resolveClauseOwner(text, idx, Boolean(relating));
      const targetHex = owner === "relating" && relating ? relating : primary;
      const expected = m[1]!.toLowerCase() === "upper" ? targetHex.upperTrigram.key : targetHex.lowerTrigram.key;
      const actual = EN_TRIGRAM_WORD_TO_KEY[m[2]!.toLowerCase()];
      if (actual && actual !== expected) {
        addViolation({
          field, rule: "R1_TRIGRAM_ORIENTATION", code: "TRIGRAM_POSITION_MISMATCH", excerpt: m[0],
          message: `${owner} hexagram #${targetHex.number} (${targetHex.englishName}) has ${m[1]!.toLowerCase()} trigram ${TRIGRAM_META[expected].natureEn}, not ${m[2]}.`,
        });
      }
    }

    // ZH Great Image 4-char natural-image check (catches 山下有雷 vs 山上有雷, 火在水上 vs 水在火上, etc.)
    for (const [head, hexNums] of ZH_GREAT_IMAGE_HEAD_TO_NUMBERS.entries()) {
      let pos = text.indexOf(head);
      while (pos !== -1) {
        if (!isNegatedOrContrasted(text, pos)) {
          const owner = resolveClauseOwner(text, pos, Boolean(relating));
          const targetHex = owner === "relating" && relating ? relating : primary;
          const targetHead = owner === "relating" && relatingHeadZh ? relatingHeadZh : primaryHeadZh;
          if (!hexNums.includes(targetHex.number) && head !== targetHead) {
            addViolation({
              field, rule: "R1_GREAT_IMAGE", code: "GREAT_IMAGE_MISMATCH", excerpt: head,
              message: `Prose states Great Image "${head}" (Hexagram ${hexNums.join("/")}), which contradicts ${owner} hexagram #${targetHex.number} (${targetHex.chineseName}: "${targetHead}").`,
            });
          }
        }
        pos = text.indexOf(head, pos + head.length);
      }
    }

    // Also catch constructed Chinese inverted Great Image phrases not in the 64-hexagram table (e.g., 山上有泉 / 泽下有地)
    for (const m of text.matchAll(/([天地雷风水火山泽])(上|下|中)(有|在|出)([天地雷风水火山泽泉])/gu)) {
      const idx = m.index ?? 0;
      if (isNegatedOrContrasted(text, idx)) continue;
      const phrase = m[0];
      if (ZH_GREAT_IMAGE_HEAD_TO_NUMBERS.has(phrase)) continue; // already checked above
      const owner = resolveClauseOwner(text, idx, Boolean(relating));
      const targetHex = owner === "relating" && relating ? relating : primary;
      const targetHead = owner === "relating" && relatingHeadZh ? relatingHeadZh : primaryHeadZh;
      if (targetHead.includes(phrase)) continue;
      const firstKey = ZH_TRIGRAM_CHAR_TO_KEY[m[1]!];
      const secondKey = m[4] === "泉" ? "kan" : ZH_TRIGRAM_CHAR_TO_KEY[m[4]!];
      if (!firstKey || !secondKey) continue;
      // "A上有B" / "A上出B" => A below, B above; "A下有B" / "A下出B" => A above, B below
      const claimedUpper = m[2] === "上" ? secondKey : m[2] === "下" ? firstKey : null;
      const claimedLower = m[2] === "上" ? firstKey : m[2] === "下" ? secondKey : null;
      if (claimedUpper && claimedLower && (claimedUpper !== targetHex.upperTrigram.key || claimedLower !== targetHex.lowerTrigram.key)) {
        addViolation({
          field, rule: "R1_GREAT_IMAGE", code: "GREAT_IMAGE_ORIENTATION_MISMATCH", excerpt: phrase,
          message: `Phrase "${phrase}" contradicts ${owner} hexagram #${targetHex.number} (${targetHex.chineseName}: "${targetHead}").`,
        });
      }
    }

    // EN spatial Great Image orientation check (e.g. "Thunder is below the mountain", "A spring emerges above the mountain", "Fire is above water")
    const enNaturePattern = "(?:heaven|sky|lake|marsh|fire|flame|thunder|wind|wood|water|spring|rain|mountain|earth|ground)";
    const enSpatialRe = new RegExp(
      `\\b(${enNaturePattern})\\s+(?:is\\s+|lies\\s+|sits\\s+|rests\\s+|moves\\s+|rises\\s+|emerges\\s+)?(above|over|below|under|beneath)\\s+(?:the\\s+)?(${enNaturePattern})\\b`,
      "gi",
    );
    for (const m of text.matchAll(enSpatialRe)) {
      const idx = m.index ?? 0;
      if (isNegatedOrContrasted(text, idx)) continue;
      const owner = resolveClauseOwner(text, idx, Boolean(relating));
      const targetHex = owner === "relating" && relating ? relating : primary;
      const keyA = EN_TRIGRAM_WORD_TO_KEY[m[1]!.toLowerCase()];
      const prep = m[2]!.toLowerCase();
      const keyB = EN_TRIGRAM_WORD_TO_KEY[m[3]!.toLowerCase()];
      if (!keyA || !keyB) continue;
      const claimedUpper = prep === "above" || prep === "over" ? keyA : keyB;
      const claimedLower = prep === "above" || prep === "over" ? keyB : keyA;
      if (claimedUpper !== targetHex.upperTrigram.key || claimedLower !== targetHex.lowerTrigram.key) {
        addViolation({
          field, rule: "R1_GREAT_IMAGE", code: "GREAT_IMAGE_ORIENTATION_MISMATCH", excerpt: m[0],
          message: `Spatial image "${m[0]}" contradicts ${owner} hexagram #${targetHex.number} (${targetHex.englishName}: upper ${targetHex.upperTrigram.natureEn}, lower ${targetHex.lowerTrigram.natureEn}).`,
        });
      }
    }

    // ------------------------------------------------------------------
    // R2. Classical Six/Nine Line Polarity Labels & Use of Nine/Six (ZH)
    // ------------------------------------------------------------------
    for (const m of text.matchAll(/(初六|初九|六二|九二|六三|九三|六四|九四|六五|九五|上六|上九)/gu)) {
      const idx = m.index ?? 0;
      if (isNegatedOrContrasted(text, idx)) continue;
      const meta = ZH_LINE_LABELS.get(m[1]!)!;
      const owner = resolveClauseOwner(text, idx, Boolean(relating));
      const polarities = owner === "relating" && relatingPolarities ? relatingPolarities : primaryPolarities;
      const targetHex = owner === "relating" && relating ? relating : primary;
      const actualPolarity = polarities[meta.position - 1];
      if (actualPolarity && actualPolarity !== meta.polarity) {
        const correctLabel = classicalLineLabelFor(meta.position, actualPolarity === "yang");
        addViolation({
          field, rule: "R2_LINE_POLARITY", code: "LINE_POLARITY_MISMATCH", excerpt: m[1]!,
          message: `${owner} hexagram #${targetHex.number} (${targetHex.chineseName}) line ${meta.position} is ${correctLabel} (${actualPolarity}), not ${m[1]}.`,
        });
      }
      // If explicitly declared as a moving line (e.g. "动爻在上六"), verify position is moving
      const nearBefore = immediatePrefix(text, idx, 10);
      if (owner === "primary" && /(?:动爻|变爻)(?:在|为|是|落于|落在)?$/u.test(nearBefore) && !facts.movingLinePositions.includes(meta.position)) {
        addViolation({
          field, rule: "R3_MOVING_LINES", code: "MOVING_LINE_POSITION_MISMATCH", excerpt: `${nearBefore}${m[1]}`,
          message: `Declared moving line at position ${meta.position} (${m[1]}), but moving lines are [${facts.movingLinePositions.join(", ")}].`,
        });
      }
    }

    for (const m of text.matchAll(/(用九|用六)/gu)) {
      const idx = m.index ?? 0;
      if (isNegatedOrContrasted(text, idx)) continue;
      const ok = (m[1] === "用九" && primary.number === 1 && facts.readingVariant === "all_lines_moving")
        || (m[1] === "用六" && primary.number === 2 && facts.readingVariant === "all_lines_moving");
      if (!ok) {
        addViolation({
          field, rule: "R2_USE_LINE", code: "USE_LINE_MISMATCH", excerpt: m[1]!,
          message: `"${m[1]}" applies only when Hexagram ${m[1] === "用九" ? "1 (乾)" : "2 (坤)"} has all six lines moving.`,
        });
      }
    }

    // ------------------------------------------------------------------
    // R3. Moving line positions & Still hexagram hallucination (ZH & EN)
    // ------------------------------------------------------------------
    // ZH explicit moving positions list (e.g., "动爻位置自下而上编号为2、4" / "动爻落在第3、4爻")
    for (const m of text.matchAll(/动爻(?:位置)?(?:自下而上)?(?:编号)?(?:为|是|落在|落于|在第|在|：|:)\s*第?([1-6一二三四五六、,，与和及\s]+)(?:两?爻)?/gu)) {
      const idx = m.index ?? 0;
      if (isNegatedOrContrasted(text, idx)) continue;
      const nums = [...m[1]!.matchAll(/[1-6一二三四五六]/gu)].map((d) => ZH_DIGIT_MAP[d[0]!]!).filter(Boolean);
      if (nums.length === 0) continue;
      const uniqueNums = [...new Set(nums)].sort((a, b) => a - b);
      const expectedSorted = [...facts.movingLinePositions].sort((a, b) => a - b);
      if (facts.readingVariant === "still_hexagram") {
        addViolation({
          field, rule: "R3_MOVING_LINES", code: "STILL_HEXAGRAM_MOVING_HALLUCINATION", excerpt: m[0],
          message: `Still hexagram has no moving lines, yet prose claims "${m[0]}".`,
        });
      } else if (uniqueNums.some((n) => !facts.movingLinePositions.includes(n))
        || (m[0].includes("编号") && uniqueNums.join(",") !== expectedSorted.join(","))) {
        addViolation({
          field, rule: "R3_MOVING_LINES", code: "MOVING_LINE_POSITION_MISMATCH", excerpt: m[0],
          message: `Stated moving line positions [${uniqueNums.join(", ")}], but sealed moving lines are [${expectedSorted.join(", ")}].`,
        });
      }
    }

    // ZH single "第N动爻"
    for (const m of text.matchAll(/第([1-6一二三四五六])动爻/gu)) {
      const idx = m.index ?? 0;
      if (isNegatedOrContrasted(text, idx)) continue;
      const posNum = ZH_DIGIT_MAP[m[1]!]!;
      if (!facts.movingLinePositions.includes(posNum)) {
        addViolation({
          field, rule: "R3_MOVING_LINES", code: "MOVING_LINE_POSITION_MISMATCH", excerpt: m[0],
          message: `Stated moving line ${posNum}, but sealed moving lines are [${facts.movingLinePositions.join(", ")}].`,
        });
      }
    }

    // EN explicit moving positions list (e.g., "The moving positions, numbered from bottom to top, are 2, 4")
    for (const m of text.matchAll(/\b(?:moving|changing)\s+(?:line\s+)?positions?(?:,\s*[^.]{0,36},)?\s+(?:are|is)\s+([1-6](?:\s*(?:,|and)\s*[1-6])*)\b/gi)) {
      const idx = m.index ?? 0;
      if (isNegatedOrContrasted(text, idx)) continue;
      const nums = [...m[1]!.matchAll(/[1-6]/g)].map((d) => Number(d[0]));
      const uniqueNums = [...new Set(nums)].sort((a, b) => a - b);
      const expectedSorted = [...facts.movingLinePositions].sort((a, b) => a - b);
      if (uniqueNums.join(",") !== expectedSorted.join(",")) {
        addViolation({
          field, rule: "R3_MOVING_LINES", code: "MOVING_LINE_POSITION_MISMATCH", excerpt: m[0],
          message: `Stated moving positions [${uniqueNums.join(", ")}], but sealed moving lines are [${expectedSorted.join(", ")}].`,
        });
      }
    }

    // EN single "changing/moving/active line (at position) N"
    for (const m of text.matchAll(/\b(?:changing|moving|active)\s+line(?:\s+at\s+position|\s+position)?\s+([1-6])\b/gi)) {
      const idx = m.index ?? 0;
      if (isNegatedOrContrasted(text, idx)) continue;
      const posNum = Number(m[1]);
      if (!facts.movingLinePositions.includes(posNum)) {
        addViolation({
          field, rule: "R3_MOVING_LINES", code: "MOVING_LINE_POSITION_MISMATCH", excerpt: m[0],
          message: `Stated active/moving line ${posNum}, but sealed moving lines are [${facts.movingLinePositions.join(", ")}].`,
        });
      }
    }

    // ------------------------------------------------------------------
    // R5. Line ownership & position-bound classical line text (ZH & EN)
    // ------------------------------------------------------------------
    // ZH line ownership: "中孚卦第3爻"
    for (const m of text.matchAll(/([\u4e00-\u9fff]{1,3})卦第([1-6一二三四五六])爻/gu)) {
      const idx = m.index ?? 0;
      if (isNegatedOrContrasted(text, idx)) continue;
      const owner = resolveClauseOwner(text, idx, Boolean(relating));
      const targetHex = owner === "relating" && relating ? relating : primary;
      const mentionedNum = matchHexagramNameZh(m[1]!);
      if (mentionedNum !== null && mentionedNum !== targetHex.number) {
        addViolation({
          field, rule: "R5_LINE_TEXT", code: "LINE_OWNERSHIP_MISMATCH", excerpt: m[0],
          message: `Attributed line ${m[2]} to "${m[1]}卦" (#${mentionedNum}), but ${owner} hexagram is #${targetHex.number} (${targetHex.chineseName}).`,
        });
      }
    }

    // EN line ownership: "The active line at position 3 belongs to Inner Truth"
    for (const m of text.matchAll(/\b(?:active\s+|changing\s+|moving\s+)?line\s+(?:at\s+position\s+|position\s+)?([1-6])\s+belongs\s+to\s+(?:Hexagram\s+\d+[,\s]+)?([A-Z][A-Za-z' -]{1,36})/gi)) {
      const idx = m.index ?? 0;
      if (isNegatedOrContrasted(text, idx)) continue;
      const mentionedNum = matchHexagramNameEn(m[2]!);
      if (mentionedNum !== null && mentionedNum !== primary.number) {
        addViolation({
          field, rule: "R5_LINE_TEXT", code: "LINE_OWNERSHIP_MISMATCH", excerpt: m[0].trim(),
          message: `Attributed line ${m[1]} to "${m[2]?.trim()}" (#${mentionedNum}), but sealed primary hexagram is #${primary.number} (${primary.englishName}).`,
        });
      }
    }

    // ZH position-bound quoted classical line text (only checks quotes explicitly bound to a line position/label)
    for (const m of text.matchAll(/(?:第([1-6一二三四五六])爻|(初六|初九|六二|九二|六三|九三|六四|九四|六五|九五|上六|上九))[^。；\n]{0,18}?[“「]([^”」]{4,80})[”」]/gu)) {
      const idx = m.index ?? 0;
      if (isNegatedOrContrasted(text, idx)) continue;
      const posNum = m[1] ? ZH_DIGIT_MAP[m[1]]! : ZH_LINE_LABELS.get(m[2]!)!.position;
      const quoteNorm = normalizeClassicalZh(m[3]!);
      if (quoteNorm.length < 4) continue;
      const expectedLineNorm = normalizeClassicalZh(primaryClassical.lines[posNum - 1]?.text ?? "");
      if (expectedLineNorm.includes(quoteNorm) || quoteNorm.includes(expectedLineNorm)) continue;
      // Check if quote matches a DIFFERENT line of primary hexagram or a foreign hexagram's classical line
      const matchedOtherPrimaryPos = primaryClassical.lines.findIndex(
        (line, lineIdx) => lineIdx !== posNum - 1 && (
          normalizeClassicalZh(line.text).includes(quoteNorm)
          || quoteNorm.includes(normalizeClassicalZh(line.text))
        ),
      );
      if (matchedOtherPrimaryPos >= 0) {
        addViolation({
          field, rule: "R5_LINE_TEXT", code: "LINE_TEXT_POSITION_MISMATCH", excerpt: m[0],
          message: `Quoted text "${m[3]}" for line ${posNum} actually belongs to line ${matchedOtherPrimaryPos + 1} of Hexagram #${primary.number}.`,
        });
        continue;
      }
      // Check foreign hexagram classical line contamination
      for (const hex of KING_WEN_HEXAGRAMS) {
        if (hex.number === primary.number || hex.number === relating?.number) continue;
        const cl = CLASSICAL_SOURCE_TEXT[hex.number];
        if (cl && cl.lines.some((line) => {
          const ln = normalizeClassicalZh(line.text);
          return ln.length >= 5 && (ln.includes(quoteNorm) || quoteNorm.includes(ln));
        })) {
          addViolation({
            field, rule: "R5_CLASSICAL_QUOTE", code: "CROSS_HEXAGRAM_LINE_QUOTE", excerpt: m[0],
            message: `Quoted classical text "${m[3]}" belongs to foreign Hexagram #${hex.number} (${hex.chineseName}), not Hexagram #${primary.number}.`,
          });
          break;
        }
      }
    }

    // EN position-bound quoted line paraphrase/text (only checks quotes explicitly bound to position N / Line N)
    for (const m of text.matchAll(/\b(?:line(?:\s+at)?\s+position|line)\s+([1-6])[^.\n]{0,90}?"([^"]{12,240})"/gi)) {
      const idx = m.index ?? 0;
      if (isNegatedOrContrasted(text, idx)) continue;
      const posNum = Number(m[1]);
      const quoteTokens = enContentTokens(m[2]!);
      if (quoteTokens.size < 2) continue;
      const expectedScore = tokenOverlapRatio(quoteTokens, enContentTokens(primaryEditorialEn.lines[posNum - 1] ?? ""));
      let bestOtherLabel = "";
      let bestOtherScore = 0;
      primaryEditorialEn.lines.forEach((lineEn, lineIdx) => {
        if (lineIdx === posNum - 1) return;
        const score = tokenOverlapRatio(quoteTokens, enContentTokens(lineEn));
        if (score > bestOtherScore) {
          bestOtherScore = score;
          bestOtherLabel = `position ${lineIdx + 1}`;
        }
      });
      const judgmentScore = tokenOverlapRatio(quoteTokens, enContentTokens(primaryEditorialEn.judgment));
      if (judgmentScore > bestOtherScore) {
        bestOtherScore = judgmentScore;
        bestOtherLabel = "the hexagram Judgment";
      }
      if (bestOtherLabel && bestOtherScore >= 0.45 && bestOtherScore >= expectedScore + 0.25) {
        addViolation({
          field, rule: "R5_LINE_TEXT", code: "LINE_TEXT_POSITION_MISMATCH", excerpt: m[0].slice(0, 120),
          message: `Quoted English line text for position ${posNum} matches ${bestOtherLabel} of Hexagram #${primary.number} instead.`,
        });
      }
    }

    // ------------------------------------------------------------------
    // R6. Non-primary/non-relating compound hexagram full names (56 names)
    // ------------------------------------------------------------------
    for (const [compoundName, hexNum] of COMPOUND_FULLNAME_TO_NUMBER.entries()) {
      if (hexNum === primary.number || hexNum === relating?.number) continue;
      let pos = text.indexOf(compoundName);
      while (pos !== -1) {
        if (!isNegatedOrContrasted(text, pos)) {
          addViolation({
            field, rule: "R6_FOREIGN_COMPOUND", code: "FOREIGN_HEXAGRAM_FULLNAME", excerpt: compoundName,
            message: `Prose cites foreign hexagram full name "${compoundName}" (#${hexNum}), which is neither primary (#${primary.number}) nor relating.`,
          });
        }
        pos = text.indexOf(compoundName, pos + compoundName.length);
      }
    }
  }

  return { valid: violations.length === 0, violations };
}

export function formatFactCorrectionFeedback(
  factRefViolations: readonly CanonicalFactRefViolation[],
  factViolations: readonly IchingFactViolation[],
  facts: DeterministicFacts,
  knowledge: DeepReadingKnowledgeBundle | null | undefined,
  locale: "en" | "zh-Hans",
): string {
  const canonical = buildCanonicalCastFacts(facts, knowledge);
  const p = canonical.primary;
  const r = canonical.relating;
  const lines = [
    ...factRefViolations.map((v) => `- [${v.field}] ${v.code}: ${v.message}`),
    ...factViolations.map((v) => `- [${v.field}] ${v.code}: ${v.message}`),
  ];
  const anchorSummary = locale === "zh-Hans"
    ? `权威事实：本卦第${p.number}卦${p.chineseName}（上${p.upperTrigram.zh}${p.upperTrigram.natureZh}下${p.lowerTrigram.zh}${p.lowerTrigram.natureZh}，大象「${p.imageZh}」）；动爻：${canonical.changingLines.length ? canonical.changingLines.map((l) => `第${l.position}爻${l.lineLabelZh}「${l.classicalTextZh}」`).join("；") : "无动爻"}；${r ? `之卦第${r.number}卦${r.chineseName}（上${r.upperTrigram.zh}${r.upperTrigram.natureZh}下${r.lowerTrigram.zh}${r.lowerTrigram.natureZh}，大象「${r.imageZh}」）` : "无之卦"}。`
    : `Authoritative facts: Primary Hexagram ${p.number} (${p.englishName}, upper ${p.upperTrigram.en}/${p.upperTrigram.natureEn}, lower ${p.lowerTrigram.en}/${p.lowerTrigram.natureEn}, Image: "${p.imageEn}"); Moving lines: ${canonical.changingLines.length ? canonical.changingLines.map((l) => `Line ${l.position} ("${l.classicalTextEn}")`).join("; ") : "none"}; Relating: ${r ? `Hexagram ${r.number} (${r.englishName}, Image: "${r.imageEn}")` : "none"}.`;
  return [
    "Previous draft failed deterministic I Ching factual validation. Fix every listed contradiction strictly while keeping natural, personalized prose (prefer [[fact:...]] references for objective classical facts):",
    ...lines,
    anchorSummary,
  ].join("\n");
}
