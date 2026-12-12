import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Sql } from "postgres";
import { decryptJsonWithKeyMaterial, encryptJsonWithKeyMaterial } from "@/lib/crypto";
import { activeDeepReadingContextSnapshotSchema, type DeepReadingContextSnapshot } from "@/domain/generation/deep-reading-contract";
import { deterministicFactsSchema } from "@/domain/generation/schemas";
import { calculateDeepReadingContextSnapshotHash } from "./integrity";
import { createDeepReadingService } from "./deep-reading-service";

const mocks = vi.hoisted(() => ({
  sql: vi.fn(),
  userId: "history-owner" as string | null,
  service: null as ReturnType<typeof createDeepReadingService> | null,
}));
vi.mock("@/server/db/client", () => ({ getPostgresClient: () => mocks.sql }));
vi.mock("@/lib/auth/session", () => ({
  resolveSession: async () => mocks.userId ? { user: { id: mocks.userId } } : null,
  getCurrentUser: async () => mocks.userId ? { id: mocks.userId } : null,
  getAnonymousHash: async () => null,
}));
vi.mock("@/server/generation/question-crypto", () => ({ decryptQuestionForGeneration: () => "Should I change to a new job?" }));
vi.mock("@/server/generation/deep-reading-capability", () => ({ isPaidDeepReadingCapabilityEnabled: () => true }));
vi.mock("@/server/generation/deep-reading-composition", () => ({ createProductionDeepReadingService: async () => mocks.service }));

import { GET } from "@/app/api/readings/[castingId]/deep/route";
import { loadCastingView, loadMyReadings } from "@/server/loaders";
import { ReadingPage } from "@/components/three-coin-result/reading-page";
import { ResultChoicePage } from "@/components/reading-result/result-choice-page";
import { renderToStaticMarkup } from "react-dom/server";

const castingId = "10000000-0000-4000-8000-000000000001";
const fixtureEnv = {
  QUESTION_ENCRYPTION_KEYS: "v1:history-regression-encryption-material",
  RESULT_INTEGRITY_KEYS: "v1:history-regression-integrity-material",
};
// Contract-backed synthetic regression data, NOT an exported private report.
// Exact historical method/version/facts: formal 2026-10-31 acceptance and
// independent owner-scoped 2026-12-07 READ ONLY reconciliation.
const historicalSnapshot = {
  schemaVersion: "deep-reading-context-v2",
  coreQuestionAtCast: "Should I change to a new job?",
  scene: "career",
  castMethod: "mei_hua_current_time",
  methodVersion: "mei-hua-gregorian-current-time-v2",
  facts: {
    method: "mei_hua_current_time", algorithmVersion: "mei-hua-gregorian-current-time-v2", classicMappingVersion: "king-wen-v1",
    lineValuesBottomUp: [8, 6, 8, 8, 8, 8], primaryHexagramNumber: 2, movingLinePositions: [2], relatingHexagramNumber: 7, readingVariant: "standard",
  },
  snapshotAt: "2026-10-31T06:25:27.538Z", knowledgeVersion: "quickiching-knowledge-v1",
  risk: { status: "allowed", ruleVersion: "risk-v3", reasonCode: "none" }, locale: "en",
  knowledge: {
    version: "quickiching-knowledge-v1",
    primary: { number: 2, name: "The Receptive", chineseName: "坤", judgment: "坤：元亨。", image: "地势坤。",
      interpretation: { coreTheme: "Support", coreMeaning: "Respond thoughtfully", strength: "Steadiness", challenge: "Over-accommodation", orientation: "Check real commitments", structureInterpretation: "Earth below earth", transitionTheme: "Coordinated support", stabilityTheme: "Maintain your boundaries" } },
    changingLines: [{ position: 2, lineValue: 6, classicalText: "直方大。", theme: "Dependable support", meaning: "Keep boundaries clear", changeDynamic: "Verify the next step", caution: "Do not assume an offer exists", reflection: "What has been confirmed?", synthesisPhrase: "Review dependable commitments" }],
    relating: { number: 7, name: "The Army", chineseName: "师", judgment: "师：贞。", image: "地中有水，师。", coreMeaning: "Coordinate dependable support", orientation: "Clarify responsibilities" },
    structuralChange: "The second changing line connects the Receptive to the Army.",
    evidence: [{ id: "primary.line.2.classical", source: "king_wen_line", hexagramNumber: 2, linePosition: 2, content: "直方大。" }],
  },
};
const historicalReport = {
  schemaVersion: "deep-reading-v3", readingVariant: "standard",
  directAnswer: "A job change depends on confirmed conditions and dependable support; this reading cannot establish what offers or options you have.",
  whyThisReading: "The Receptive and the second changing line point toward clear boundaries and dependable support before coordinating a next step.",
  whatMattersMost: ["Keep your boundaries clear while checking which commitments are dependable."],
  whatToDoNext: ["Identify one reversible next step and check what support has actually been confirmed."],
  uncertaintyAndBoundaries: "The report does not know your current employment, finances or available offers and cannot determine another person's decisions.",
  interpretiveBasisReferences: [{ evidenceId: "primary.line.2.classical" }],
  disclaimer: "Use this as reflective guidance, not a prediction or substitute for your own judgment.",
};
const snapshotWithoutLocale = Object.fromEntries(Object.entries(historicalSnapshot).filter(([key]) => key !== "locale"));
const v1Snapshot = {
  ...snapshotWithoutLocale, schemaVersion: "deep-reading-context-v1", castMethod: "three_coin", methodVersion: "three-coin-v1",
  facts: { ...historicalSnapshot.facts, method: "three_coin", algorithmVersion: "three-coin-v1" },
  context: { contextNotes: "I am considering the next step in a career transition.", options: [], constraints: [], concerns: [], interpretationGoal: "what_do_i_need_to_see_clearly", locale: "en" },
};
const v2Report = {
  schemaVersion: "deep-reading-v2", readingVariant: "standard", directAnswer: historicalReport.directAnswer,
  situationMapping: historicalReport.whyThisReading,
  keyTensions: ["Check dependable support before making a larger commitment."],
  conditionalDirection: historicalReport.directAnswer, signalsToWatch: historicalReport.whatMattersMost,
  practicalReflection: historicalReport.whyThisReading, uncertaintyAndBoundaries: historicalReport.uncertaintyAndBoundaries,
  interpretiveBasisReferences: historicalReport.interpretiveBasisReferences, disclaimer: historicalReport.disclaimer,
};

let row: Record<string, any>;
let outputPresent: boolean;
let snapshotPresent: boolean;
const workflowStarter = { startDeepReadingWorkflow: vi.fn() };
const begin = vi.fn(async (callback: (transaction: Sql) => Promise<unknown>) => callback(mocks.sql as unknown as Sql));

function storeSnapshot(snapshot: Record<string, any> = historicalSnapshot, report: unknown = historicalReport, storedCastingId = castingId) {
  const encrypted = encryptJsonWithKeyMaterial(snapshot, "deep-reading-context-snapshot", "v1", "history-regression-encryption-material", storedCastingId);
  row = {
    id: storedCastingId, user_id: "history-owner", deleted_at: null, lifecycle: "revealed", risk_status: "allowed", scene: "career", generation_epoch: 0,
    method: snapshot.castMethod, algorithm_version: snapshot.methodVersion, classic_mapping_version: "king-wen-v1",
    line_values: snapshot.facts.lineValuesBottomUp, primary_hexagram_number: 2, moving_line_positions: [2], relating_hexagram_number: 7,
    created_at: new Date("2026-10-31T06:25:00Z"), updated_at: new Date("2026-10-31T06:25:44.470Z"),
    question_version_id: "question-1", reading_id: storedCastingId, reading_job_id: "job-completed", reading_output: report, output: report,
    schema_version: (report as { schemaVersion?: string })?.schemaVersion,
    ciphertext: encrypted.data, iv: encrypted.iv, auth_tag: encrypted.tag, encryption_key_version: encrypted.v,
    snapshot_ciphertext: encrypted.data, snapshot_iv: encrypted.iv, snapshot_auth_tag: encrypted.tag, snapshot_encryption_key_version: encrypted.v,
    snapshot_hash: calculateDeepReadingContextSnapshotHash(snapshot as DeepReadingContextSnapshot, fixtureEnv), result_hmac: "not-used-by-read-path",
  };
  outputPresent = true;
  snapshotPresent = true;
}

async function getReport() {
  return GET(new Request(`https://www.quickiching.com/api/readings/${castingId}/deep`), { params: Promise.resolve({ castingId }) });
}

describe("delivered Deep Reading historical read-only regression", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.userId = "history-owner";
    for (const [key, value] of Object.entries(fixtureEnv)) vi.stubEnv(key, value);
    vi.stubEnv("DATABASE_ADAPTER_MODE", "postgres");
    vi.stubEnv("DATABASE_URL", "postgresql://fixture@localhost/deep-reading-unit-only");
    storeSnapshot();
    mocks.sql.mockImplementation(async (parts: TemplateStringsArray, ...values: unknown[]) => {
      const query = parts.join("?").toLowerCase();
      if (!query.trim().startsWith("select")) throw new Error("UNEXPECTED_BUSINESS_WRITE");
      if (query.includes("from users")) return [{ id: values[0] }];
      if (query.includes("from casting_sessions s")) {
        const methodIncluded = query.includes(`'${row.method}'`) || values.includes(row.method);
        return methodIncluded && values.includes(row.user_id) ? [row] : [];
      }
      if (query.includes("from casting_sessions")) return [row];
      if (query.includes("from deep_reading_results")) return outputPresent ? [row] : [];
      if (query.includes("from deep_reading_context_snapshots")) return snapshotPresent ? [row] : [];
      if (query.includes("from entitlement_batches")) return [{ available: 0 }];
      if (query.includes("from generation_jobs")) return [];
      throw new Error("UNEXPECTED_QUERY");
    });
    Object.assign(mocks.sql, { begin });
    mocks.service = createDeepReadingService({ sql: mocks.sql as unknown as Sql, workflowStarter, env: fixtureEnv });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("reopens the contract-backed historical v3 report through the real service and GET route", async () => {
    await expect(mocks.service!.getDeepReadingStatus({ userId: "history-owner", castingId })).resolves.toMatchObject({ status: "completed", output: historicalReport, snapshot: historicalSnapshot });
    const first = await getReport();
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("no-store");
    const payload = await first.json();
    expect(payload.context).toMatchObject({ question: historicalSnapshot.coreQuestionAtCast, readOnly: true, castMethod: "mei_hua_current_time", methodVersion: historicalSnapshot.methodVersion });
    expect(payload.viewModel.coreLead).toContain("job change");
    expect(payload.viewModel.changeItems).toEqual(historicalReport.whatMattersMost);
    expect(payload.viewModel.actionSignals).toEqual([]);
    expect(payload).not.toHaveProperty("snapshot");
    expect(payload).not.toHaveProperty("output");
    await expect((await getReport()).json()).resolves.toEqual(payload);
    expect(begin).not.toHaveBeenCalled();
    expect(workflowStarter.startDeepReadingWorkflow).not.toHaveBeenCalled();
  });

  it("proves the regression is schema rejection after valid AES-GCM, not a key or authentication failure", () => {
    const decrypted = decryptJsonWithKeyMaterial({ v: row.encryption_key_version, data: row.ciphertext, iv: row.iv, tag: row.auth_tag },
      "deep-reading-context-snapshot", "history-regression-encryption-material", castingId);
    expect(decrypted).toEqual(historicalSnapshot);
    const active = activeDeepReadingContextSnapshotSchema.safeParse(decrypted);
    expect(active.success).toBe(false);
    if (!active.success) expect(active.error.issues.map(({ path }) => path.join("."))).toEqual(expect.arrayContaining(["castMethod", "facts.method"]));
  });

  it("includes the original method and six lines in the owner's My Readings", async () => {
    const before = structuredClone(row);
    const readings = await loadMyReadings({ id: "history-owner", email: "owner@example.test" });
    expect(readings).toHaveLength(1);
    expect(readings[0]).toMatchObject({ method: "mei_hua_current_time", primaryHexagramNumber: 2, relatingHexagramNumber: 7, lineValues: [8, 6, 8, 8, 8, 8], hasReading: true });
    expect(row).toEqual(before);
  });

  it("keeps valid historical records visible when one record fails decryption, integrity or contract validation", async () => {
    const validRows = ["10000000-0000-4000-8000-000000000002", "10000000-0000-4000-8000-000000000003"].map((id) => {
      storeSnapshot(historicalSnapshot, historicalReport, id);
      return structuredClone(row);
    });
    const originalSql = mocks.sql.getMockImplementation()!;
    for (const damage of [
      () => { row.ciphertext = row.snapshot_ciphertext = "invalid-ciphertext"; },
      () => { row.encryption_key_version = row.snapshot_encryption_key_version = "missing-version"; },
      () => { row.snapshot_hash = "invalid-snapshot-mac"; },
      () => storeSnapshot({ ...historicalSnapshot, coreQuestionAtCast: "Short" }),
      () => storeSnapshot(historicalSnapshot, { ...historicalReport, directAnswer: "Short" }),
    ]) {
      storeSnapshot();
      damage();
      const mixedRows = [validRows[0], row, validRows[1]];
      const before = structuredClone(mixedRows);
      mocks.sql.mockImplementation(async (parts: TemplateStringsArray, ...values: unknown[]) => {
        if (parts.join("?").toLowerCase().includes("from casting_sessions s")) {
          return values.includes("history-owner") ? mixedRows : [];
        }
        return originalSql(parts, ...values);
      });
      const readings = await loadMyReadings({ id: "history-owner", email: "owner@example.test" });
      expect(readings.map(({ id }) => id)).toEqual(validRows.map(({ id }) => id));
      for (const reading of readings) expect(reading).toMatchObject({ method: "mei_hua_current_time",
        question: historicalSnapshot.coreQuestionAtCast, primaryHexagramNumber: 2, relatingHexagramNumber: 7,
        lineValues: [8, 6, 8, 8, 8, 8], movingLinePositions: [2], hasReading: true });
      expect((await getReport()).status).toBe(500);
      await expect(ReadingPage({ pageMode: "deep", searchParams: Promise.resolve({ session: castingId }) })).rejects.toThrow();
      expect(mixedRows).toEqual(before);
    }
    expect(begin).not.toHaveBeenCalled();
    expect(workflowStarter.startDeepReadingWorkflow).not.toHaveBeenCalled();
    expect(mocks.sql.mock.calls.every(([parts]) => parts.join("?").trim().startsWith("select"))).toBe(true);
  });

  it("restores the owner-scoped page loader without re-signing or rewriting the snapshot", async () => {
    const before = structuredClone(row);
    const view = await loadCastingView(castingId);
    expect(view?.session.method).toBe("mei_hua_current_time");
    expect(view?.reading?.snapshot).toEqual(historicalSnapshot);
    expect(view?.reading?.report).toEqual(historicalReport);
    expect(row).toEqual(before);
    expect(begin).not.toHaveBeenCalled();
  });

  it("reads only the evidenced v1 three-coin snapshot / delivered v2 report pair", async () => {
    storeSnapshot(v1Snapshot, v2Report);
    const response = await getReport();
    expect(response.status).toBe(200);
    expect((await response.json()).viewModel.sourceSchemaVersion).toBe("deep-reading-v2");
    expect(begin).not.toHaveBeenCalled();
    expect(workflowStarter.startDeepReadingWorkflow).not.toHaveBeenCalled();
  });

  it.each(["free", "deep"] as const)("renders historical %s without an active-method builder or any generation controls", async (pageMode) => {
    const before = structuredClone(row);
    const html = renderToStaticMarkup(await ReadingPage({ pageMode, searchParams: Promise.resolve({ session: castingId }) }));
    expect(html).toContain("data-historical-reading-read-only");
    expect(html).toContain('data-original-cast-method="mei_hua_current_time"');
    expect(html).toContain("Mei Hua · Current Time (historical)");
    expect(html).toContain("mei-hua-gregorian-current-time-v2");
    expect(html).toContain("deep-reading-v3");
    expect(html).toContain("8, 6, 8, 8, 8, 8");
    expect(html).not.toContain("data-start-deep-reading");
    expect(html).not.toContain("Mei Hua Yi Shu");
    expect(html).not.toContain("Three-Coin Method");
    if (pageMode === "deep") {
      expect(html).toContain(historicalReport.directAnswer);
      expect(html).toContain(historicalReport.whyThisReading);
      expect(html).toContain(historicalReport.uncertaintyAndBoundaries.replace(/'/g, "&#x27;"));
      // Historical Mei Hua v3 renders with v3 section semantics without duplicating whatMattersMost as actionSignals
      expect(html).toContain("What Matters Most");
      expect(html).toContain("Boundaries &amp; What Remains Uncertain");
      expect(html).not.toContain("What This Change Can Bring");
      expect(html).not.toContain("When It’s Worth Taking Action");
      expect(html).not.toContain("Signals that it’s worth taking action:");
      expect(html).not.toContain("More suitable to keep observing if:");
      expect(html.split(historicalReport.whatMattersMost[0]).length - 1).toBe(1);
    }
    expect(row).toEqual(before);
    expect(begin).not.toHaveBeenCalled();
    expect(workflowStarter.startDeepReadingWorkflow).not.toHaveBeenCalled();
  });

  it("renders historical Mei Hua v3 in Chinese with v3 headings and no duplicate whatMattersMost", async () => {
    const htmlZh = renderToStaticMarkup(await ReadingPage({ pageMode: "deep", locale: "zh-Hans", searchParams: Promise.resolve({ session: castingId }) }));
    expect(htmlZh).toContain("最值得关注的要点");
    expect(htmlZh).toContain("解读边界与待观察条件");
    expect(htmlZh).not.toContain("这件事可能带来什么变化");
    expect(htmlZh).not.toContain("什么情况下值得行动");
    expect(htmlZh).not.toContain("值得行动的信号：");
    expect(htmlZh).not.toContain("更适合继续观察的信号：");
    expect(htmlZh.split(historicalReport.whatMattersMost[0]).length - 1).toBe(1);
  });

  it("routes historical Choice directly to its read-only saved result instead of pretending it is a current method", async () => {
    await expect(ResultChoicePage({ searchParams: Promise.resolve({ session: castingId }) })).rejects.toMatchObject({
      digest: expect.stringContaining(`/readings/result?session=${castingId}`),
    });
  });

  it("preserves all four v2 tensions, five signals and original text in the read-only report", async () => {
    const report = { ...v2Report,
      keyTensions: Array.from({ length: 4 }, (_, i) => `Original tension ${i + 1}: check dependable support before committing.`),
      signalsToWatch: Array.from({ length: 5 }, (_, i) => `Original signal ${i + 1}: look for concrete commitments and evidence.`),
    };
    storeSnapshot(v1Snapshot, report);
    const html = renderToStaticMarkup(await ReadingPage({ pageMode: "deep", searchParams: Promise.resolve({ session: castingId }) }));
    expect(html).toContain("deep-reading-v2");
    expect(html).toContain("What This Change Can Bring");
    expect(html).toContain("When It’s Worth Taking Action");
    expect(html).toContain("Signals that it’s worth taking action:");
    expect(html).toContain("More suitable to keep observing if:");
    expect(html).not.toContain("Boundaries &amp; What Remains Uncertain");
    for (const item of [...report.keyTensions, ...report.signalsToWatch]) expect(html).toContain(item);
    expect(html).toContain(report.situationMapping);
    expect(html).not.toContain("data-start-deep-reading");
  });

  it("rejects a different account before reading the paid output or snapshot", async () => {
    mocks.userId = "other-account";
    expect((await getReport()).status).toBe(404);
    await expect(loadCastingView(castingId)).resolves.toBeNull();
    await expect(loadMyReadings({ id: "other-account", email: "other@example.test" })).resolves.toEqual([]);
    expect(mocks.sql.mock.calls.some(([parts]) => parts.join("?").includes("select output from deep_reading_results"))).toBe(false);
  });

  it.each(["ciphertext", "auth_tag", "snapshot_hash", "encryption_key_version"])("continues to reject a tampered %s", async (field) => {
    const original = String(row[field]);
    row[field] = field === "encryption_key_version" ? "missing-version" : `${original.startsWith("A") ? "B" : "A"}${original.slice(1)}`;
    expect(row[field]).not.toBe(original);
    row.snapshot_ciphertext = row.ciphertext;
    row.snapshot_auth_tag = row.auth_tag;
    row.snapshot_encryption_key_version = row.encryption_key_version;
    const response = await getReport();
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({ error: "DEEP_READING_STATUS_FAILED" });
    await expect(loadCastingView(castingId)).rejects.toThrow();
    expect(begin).not.toHaveBeenCalled();
  });

  it("requires the correct encryption key material and retains versioned key lookup", async () => {
    mocks.service = createDeepReadingService({ sql: mocks.sql as unknown as Sql, workflowStarter,
      env: { ...fixtureEnv, QUESTION_ENCRYPTION_KEYS: "v1:incorrect-existing-version-material" } });
    expect((await getReport()).status).toBe(500);
    mocks.service = createDeepReadingService({ sql: mocks.sql as unknown as Sql, workflowStarter,
      env: { ...fixtureEnv, QUESTION_ENCRYPTION_KEYS: `v2:new-unused-test-material,${fixtureEnv.QUESTION_ENCRYPTION_KEYS}` } });
    expect((await getReport()).status).toBe(200);
    expect(workflowStarter.startDeepReadingWorkflow).not.toHaveBeenCalled();
  });

  it("retains the authenticated and soft-delete read fences", async () => {
    mocks.userId = null;
    expect((await getReport()).status).toBe(401);
    expect(mocks.sql).not.toHaveBeenCalled();
    mocks.userId = "history-owner";
    row.deleted_at = new Date();
    expect((await getReport()).status).toBe(404);
  });

  it("does not read a retired-method report without its authenticated original snapshot", async () => {
    snapshotPresent = false;
    expect((await getReport()).status).toBe(500);
  });

  it("rejects a re-signed active-method snapshot substituted for a historical cast", async () => {
    storeSnapshot({ ...historicalSnapshot, castMethod: "mei_hua_number_time", methodVersion: "mei-hua-number-moment-classical-v1",
      facts: { ...historicalSnapshot.facts, method: "mei_hua_number_time", algorithmVersion: "mei-hua-number-moment-classical-v1" } });
    row.method = "mei_hua_current_time";
    row.algorithm_version = historicalSnapshot.methodVersion;
    expect((await getReport()).status).toBe(500);
    await expect(loadCastingView(castingId)).rejects.toThrow("DEEP_READING_CAST_SNAPSHOT_MISMATCH");
  });

  it("retains casting-ID AAD binding for authentic historical ciphertext", async () => {
    const encrypted = encryptJsonWithKeyMaterial(historicalSnapshot, "deep-reading-context-snapshot", "v1", "history-regression-encryption-material", "different-casting-id");
    row.ciphertext = encrypted.data;
    row.iv = encrypted.iv;
    row.auth_tag = encrypted.tag;
    expect((await getReport()).status).toBe(500);
  });

  it.each([
    { schemaVersion: "deep-reading-context-v99" },
    { coreQuestionAtCast: "Short" },
    { methodVersion: "unproven-historical-version" },
    { castMethod: "manual" },
    { facts: { ...historicalSnapshot.facts, method: "three_coin" } },
    { facts: { ...historicalSnapshot.facts, lineValuesBottomUp: [8, 6, 8, 8, 8, 10] } },
    { risk: { ...historicalSnapshot.risk, status: "emergency_blocked" } },
    { unexpected: "must not be stripped to fit a schema" },
  ])("rejects invalid historical data even with authentic encryption and a matching MAC: %j", async (change) => {
    storeSnapshot({ ...historicalSnapshot, ...change });
    expect((await getReport()).status).toBe(500);
    expect(begin).not.toHaveBeenCalled();
  });

  it("does not use the v2 read adapter without its valid historical snapshot", async () => {
    row.output = v2Report;
    expect((await getReport()).status).toBe(500);
  });

  it("rejects a structurally valid historical report whose variant contradicts the sealed cast", async () => {
    storeSnapshot(historicalSnapshot, { ...historicalReport, readingVariant: "still_hexagram" });
    expect((await getReport()).status).toBe(500);
    await expect(loadMyReadings({ id: "history-owner", email: "owner@example.test" })).resolves.toEqual([]);
  });

  it("does not relax active facts, active snapshots or generation for the retired method", async () => {
    expect(deterministicFactsSchema.safeParse(historicalSnapshot.facts).success).toBe(false);
    expect(activeDeepReadingContextSnapshotSchema.safeParse(historicalSnapshot).success).toBe(false);
    expect(activeDeepReadingContextSnapshotSchema.safeParse(v1Snapshot).success).toBe(false);
    outputPresent = false;
    await expect(mocks.service!.requestDeepReading({ userId: "history-owner", castingId })).rejects.toThrow();
    expect(workflowStarter.startDeepReadingWorkflow).not.toHaveBeenCalled();
    expect(mocks.sql.mock.calls.every(([parts]) => parts.join("?").trim().startsWith("select"))).toBe(true);
  });
});
