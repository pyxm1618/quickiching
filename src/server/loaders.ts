import { repo } from "@/server/repository";
import { getCurrentUser, getAnonymousHash } from "@/lib/auth/session";
import { hexagramByNumber } from "@/domain/casting/hexagrams/king-wen";
import { buildHexagramResult } from "@/domain/casting/hexagrams/compute";
import type { LineValue } from "@/domain/casting/types";
import { evaluateRisk } from "@/domain/risk/engine";
import type { CastingSession } from "@/server/repository";
import { readingReportSchema } from "@/domain/generation/deep-reading-contract";
import {
  HISTORICAL_MEI_HUA_METHOD, HISTORICAL_MEI_HUA_VERSION,
  type ReadableCastingMethod, type StoredDeepReadingContextSnapshot,
} from "@/domain/generation/deep-reading-history";
import { assertHistoricalDeepReadingCastSnapshot, decryptStoredDeepReadingContextSnapshot } from "@/server/generation/deep-reading-snapshot";
import { calculateDeepReadingContextSnapshotHash } from "@/server/generation/integrity";
import type { Sql } from "postgres";

export type CastingView = {
  session: Omit<CastingSession, "method"> & { method: ReadableCastingMethod };
  owns: boolean;
  isAuthed: boolean;
  context: string;
  result: {
    primaryHexagramNumber: number;
    primaryName: string;
    movingLinePositions: number[];
    relatingHexagramNumber: number | null;
    relatingName: string | null;
    lineValues: number[];
    algorithmVersion: string;
    classicMappingVersion: string;
    methodCalculation: unknown;
  } | null;
  preview: { status: string; relevanceStatement: string | null } | null;
  reading: { status: string; report: Record<string, unknown> | null; id: string | null; snapshot: StoredDeepReadingContextSnapshot | null } | null;
  activeJobStatus?: "queued" | "running" | null;
  steps: { stepKind: string; lineIndex: number; changeIndex: number | null; lineValue: number | null }[];
  clocks: { castingExpired: boolean; revealExpired: boolean };
};

function readStoredSnapshot(castingId: string, row: Record<string, any>): StoredDeepReadingContextSnapshot {
  const snapshot = decryptStoredDeepReadingContextSnapshot(castingId, {
    ciphertext: String(row.snapshot_ciphertext), iv: String(row.snapshot_iv),
    authTag: String(row.snapshot_auth_tag), encryptionKeyVersion: String(row.snapshot_encryption_key_version),
  });
  if (calculateDeepReadingContextSnapshotHash(snapshot) !== String(row.snapshot_hash)) {
    throw new Error("DEEP_READING_SNAPSHOT_INTEGRITY_INVALID");
  }
  assertHistoricalDeepReadingCastSnapshot(snapshot, row);
  return snapshot;
}

export async function loadCastingView(castingId: string): Promise<CastingView | null> {
  const user = await getCurrentUser({ allowUnavailable: true });
  const anonHash = await getAnonymousHash();

  if (process.env.DATABASE_ADAPTER_MODE === "postgres" && process.env.DATABASE_URL) {
    const { getPostgresClient } = await import("@/server/db/client");
    const sql = getPostgresClient();
    const rows = await sql`
      select
        c.id, c.user_id, c.method, c.lifecycle, c.risk_status, c.scene,
        c.interpretation_goal, c.generation_epoch, c.deleted_at, c.created_at, c.updated_at,
        q.id as question_version_id, q.ciphertext as question_ciphertext,
        q.iv as question_iv, q.auth_tag as question_auth_tag,
        q.encryption_key_version as question_encryption_key_version,
        r.line_values, r.primary_hexagram_number, r.moving_line_positions,
        r.relating_hexagram_number, r.algorithm_version, r.classic_mapping_version, r.method_calculation,
        d.job_id as reading_job_id, d.output as reading_output,
        aj.status as active_job_status,
        ds.ciphertext as snapshot_ciphertext, ds.iv as snapshot_iv, ds.auth_tag as snapshot_auth_tag,
        ds.encryption_key_version as snapshot_encryption_key_version, ds.snapshot_hash
      from casting_sessions c
      left join lateral (
        select * from question_versions
        where casting_id = c.id
        order by version_number desc
        limit 1
      ) q on true
      left join cast_results r on r.casting_id = c.id
      left join deep_reading_results d on d.casting_id = c.id
      left join lateral (
        select status from generation_jobs
        where casting_id = c.id
          and kind = 'deep_reading'
          and status in ('queued', 'running')
        order by created_at desc
        limit 1
      ) aj on true
      left join deep_reading_context_snapshots ds on ds.casting_id = c.id
      where c.id = ${castingId} and c.deleted_at is null
      limit 1
    ` as Array<Record<string, any>>;

    const row = rows[0];
    if (!row) return null;

    const owns = user ? String(row.user_id) === user.id : false;
    if (!owns) return null;

    let context = "";
    if (row.question_version_id != null) {
      try {
        const { decryptQuestionForGeneration } = await import("@/server/generation/question-crypto");
        context = decryptQuestionForGeneration(row);
      } catch {
        context = "";
      }
    }

    const hexNum = row.primary_hexagram_number != null ? Number(row.primary_hexagram_number) : null;
    const relNum = row.relating_hexagram_number != null ? Number(row.relating_hexagram_number) : null;
    const lineVals = (row.line_values as number[]) ?? [];
    const movingLines = (row.moving_line_positions as number[]) ?? [];

    const result = hexNum != null
      ? {
          primaryHexagramNumber: hexNum,
          primaryName: hexagramByNumber(hexNum).englishName,
          movingLinePositions: movingLines,
          relatingHexagramNumber: relNum,
          relatingName: relNum ? hexagramByNumber(relNum).englishName : null,
          lineValues: lineVals,
          algorithmVersion: String(row.algorithm_version ?? "three-coin-v1"),
          classicMappingVersion: String(row.classic_mapping_version ?? "king-wen-v1"),
          methodCalculation: row.method_calculation,
        }
      : null;

    let completedSnapshot: StoredDeepReadingContextSnapshot | null = null;
    if (row.reading_output != null && row.snapshot_ciphertext != null) {
      completedSnapshot = readStoredSnapshot(castingId, row);
    }
    const reading = row.reading_output != null
      ? { status: "completed", report: row.reading_output, id: String(row.reading_job_id ?? ""), snapshot: completedSnapshot }
      : null;
    const activeJobStatus: "queued" | "running" | null = reading === null
      && (row.active_job_status === "queued" || row.active_job_status === "running")
      ? row.active_job_status
      : null;

    const session: CastingView["session"] = {
      id: String(row.id),
      userId: row.user_id ? String(row.user_id) : null,
      anonymousSessionHash: null,
      anonymousHashKeyVersion: null,
      method: row.method,
      lifecycle: row.lifecycle,
      riskStatus: row.risk_status,
      scene: row.scene,
      interpretationGoal: row.interpretation_goal,
      currentQuestionVersionId: row.question_version_id ? String(row.question_version_id) : null,
      questionFingerprint: null,
      fingerprintKeyVersion: null,
      algorithmVersion: String(row.algorithm_version ?? "three-coin-v1"),
      firstIrreversibleStepAt: null,
      castingExpiresAt: null,
      completedAt: null,
      revealExpiresAt: null,
      revealedAt: null,
      duplicateOfCastingId: null,
      deletedAt: null,
      purgeAfter: null,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };

    return {
      session,
      owns,
      isAuthed: !!user,
      context,
      result,
      preview: null,
      reading,
      activeJobStatus,
      steps: lineVals.map((v, i) => ({
        stepKind: "coin",
        lineIndex: i,
        changeIndex: null,
        lineValue: v,
      })),
      clocks: { castingExpired: false, revealExpired: false },
    };
  }

  const session = repo.getCastingSession(castingId);
  if (!session) return null;
  const owns = repo.ownsCasting(castingId, user?.id ?? null, anonHash);
  const canReadResult = repo.canReadRevealedResult(castingId, user?.id ?? null);
  const context = canReadResult ? repo.getLatestQuestionContext(castingId) : "";
  const cr = canReadResult ? repo.getCastResult(castingId) : undefined;
  const result = cr
    ? {
        primaryHexagramNumber: cr.primaryHexagramNumber,
        primaryName: hexagramByNumber(cr.primaryHexagramNumber).englishName,
        movingLinePositions: cr.movingLinePositions,
        relatingHexagramNumber: cr.relatingHexagramNumber,
        relatingName: cr.relatingHexagramNumber ? hexagramByNumber(cr.relatingHexagramNumber).englishName : null,
        lineValues: cr.lineValues,
        algorithmVersion: cr.algorithmVersion,
        classicMappingVersion: cr.classicMappingVersion,
        methodCalculation: cr.methodCalculation,
      }
    : null;
  const preview = canReadResult ? repo.getPreview(castingId) : undefined;
  const reading = canReadResult ? repo.getReadingByCasting(castingId) : undefined;
  const steps = repo.getSteps(castingId).map((s) => ({
    stepKind: s.stepKind,
    lineIndex: s.lineIndex,
    changeIndex: s.changeIndex,
    lineValue: s.lineValue,
  }));
  const clocks = repo.evaluateSessionClocks(session, new Date());
  return {
    session,
    owns,
    isAuthed: !!user,
    context,
    result,
    preview: preview ? { status: preview.status, relevanceStatement: preview.relevanceStatement } : null,
    reading: reading
      ? { status: reading.status, report: reading.report, id: reading.id, snapshot: null }
      : null,
    activeJobStatus: reading && (reading.status === "generating" || reading.status === "reserved" || reading.status === "validating")
      ? "running"
      : null,
    steps,
    clocks,
  };
}

export async function loadMyReadings(
  resolvedUser?: { id: string; email: string } | null,
  locale: "en" | "zh-Hans" = "en",
): Promise<
  Array<{
    id: string;
    method: string;
    scene: string;
    lifecycle: string;
    riskStatus: string;
    createdAt: Date;
    primaryHexagramNumber: number;
    primaryName: string;
    lineValues: readonly LineValue[];
    movingLinePositions: readonly number[];
    relatingHexagramNumber: number | null;
    relatingName: string | null;
    question: string | null;
    hasPreview: boolean;
    hasReading: boolean;
  }>
> {
  const user = resolvedUser === undefined ? await getCurrentUser() : resolvedUser;
  if (!user) return [];

  if (process.env.DATABASE_ADAPTER_MODE === "postgres" && process.env.DATABASE_URL) {
    const { getPostgresClient } = await import("@/server/db/client");
    const sql = getPostgresClient();
    const rows = await sql`
      select
        s.id, s.method, s.scene, s.lifecycle, s.risk_status, s.created_at,
        c.primary_hexagram_number, c.line_values, c.moving_line_positions, c.relating_hexagram_number,
        c.algorithm_version, c.classic_mapping_version,
        q.id as question_version_id, q.ciphertext as question_ciphertext,
        q.iv as question_iv, q.auth_tag as question_auth_tag,
        q.encryption_key_version as question_encryption_key_version,
        p.casting_id as preview_id,
        d.casting_id as reading_id,
        case when s.method = ${HISTORICAL_MEI_HUA_METHOD} then d.output end as reading_output,
        case when s.method = ${HISTORICAL_MEI_HUA_METHOD} then ds.ciphertext end as snapshot_ciphertext,
        case when s.method = ${HISTORICAL_MEI_HUA_METHOD} then ds.iv end as snapshot_iv,
        case when s.method = ${HISTORICAL_MEI_HUA_METHOD} then ds.auth_tag end as snapshot_auth_tag,
        case when s.method = ${HISTORICAL_MEI_HUA_METHOD} then ds.encryption_key_version end as snapshot_encryption_key_version,
        case when s.method = ${HISTORICAL_MEI_HUA_METHOD} then ds.snapshot_hash end as snapshot_hash
      from casting_sessions s
      inner join cast_results c on c.casting_id = s.id
      left join lateral (
        select * from question_versions where casting_id = s.id
        order by version_number desc limit 1
      ) q on true
      left join preview_results p on p.casting_id = s.id
      left join deep_reading_results d on d.casting_id = s.id
      left join deep_reading_context_snapshots ds on ds.casting_id = s.id
      where s.user_id = ${user.id} and s.deleted_at is null
        and s.lifecycle = 'revealed'
        and (s.method in ('three_coin', 'yarrow_stalk', 'mei_hua_number_time', 'manual')
          or (s.method = ${HISTORICAL_MEI_HUA_METHOD} and c.algorithm_version = ${HISTORICAL_MEI_HUA_VERSION}
            and d.schema_version = 'deep-reading-v3'))
      order by s.created_at desc
    ` as Array<Record<string, any>>;

    const { decryptQuestionForGeneration } = await import("@/server/generation/question-crypto");
    return rows.filter((r) => Array.isArray(r.line_values) && r.line_values.length === 6
      && r.line_values.every((value: unknown) => typeof value === "number" && [6, 7, 8, 9].includes(value))
      && Number.isInteger(r.primary_hexagram_number) && r.primary_hexagram_number >= 1 && r.primary_hexagram_number <= 64
    ).flatMap((r) => {
      const hexNum = Number(r.primary_hexagram_number);
      const lineValues = r.line_values.map((value: unknown) => Number(value)) as LineValue[];
      let historicalSnapshot: StoredDeepReadingContextSnapshot | null = null;
      if (r.method === HISTORICAL_MEI_HUA_METHOD) {
        try {
          historicalSnapshot = readStoredSnapshot(String(r.id), r);
          const report = readingReportSchema.safeParse(r.reading_output);
          if (!report.success || report.data.readingVariant !== historicalSnapshot.facts.readingVariant) throw new Error("DEEP_READING_REPORT_UNSUPPORTED");
        } catch (error) {
          // Keep invalid historical entries inaccessible without failing the owner's entire list.
          if (error instanceof Error && [
            "QUESTION_KEY_UNAVAILABLE", "DEEP_READING_SNAPSHOT_INVALID",
            "DEEP_READING_SNAPSHOT_INTEGRITY_INVALID", "DEEP_READING_CAST_SNAPSHOT_MISMATCH",
            "DEEP_READING_REPORT_UNSUPPORTED",
          ].includes(error.message)) return [];
          throw error;
        }
      }
      const castFacts = historicalSnapshot?.facts ?? buildHexagramResult({ lineValuesBottomUp: lineValues, method: "three_coin" });
      const relatingNum = castFacts.relatingHexagramNumber;
      let question: string | null = null;
      if (historicalSnapshot) {
        question = historicalSnapshot.coreQuestionAtCast;
      } else if (r.question_version_id != null) {
        try {
          question = decryptQuestionForGeneration(r);
        } catch (error) {
          // Isolate a single unreadable/corrupted entry without failing the owner's entire list
          // or disguising a decryption failure as an untitled reading.
          if (error instanceof Error && [
            "QUESTION_DECRYPT_FAILED",
            "QUESTION_KEY_UNAVAILABLE",
          ].includes(error.message)) {
            return [];
          }
          throw error;
        }
      }
      return [{
        id: String(r.id),
        question,
        method: String(r.method),
        scene: String(r.scene),
        lifecycle: String(r.lifecycle),
        riskStatus: String(r.risk_status),
        createdAt: new Date(r.created_at),
        primaryHexagramNumber: hexNum,
        primaryName: locale === "zh-Hans" ? hexagramByNumber(hexNum).chineseName : hexagramByNumber(hexNum).englishName,
        lineValues,
        movingLinePositions: castFacts.movingLinePositions,
        relatingHexagramNumber: relatingNum,
        relatingName: relatingNum == null ? null : (locale === "zh-Hans" ? hexagramByNumber(relatingNum).chineseName : hexagramByNumber(relatingNum).englishName),
        hasPreview: r.preview_id != null,
        hasReading: r.reading_id != null,
      }];
    });
  }

  const historyMethods = new Set(["three_coin", "yarrow_stalk", "mei_hua_number_time", "manual"]);
  return repo.listCastsForUser(user.id).filter((s) =>
    historyMethods.has(s.method) && repo.canReadRevealedResult(s.id, user.id) && !!repo.getCastResult(s.id)
  ).map((s) => {
    const cr = repo.getCastResult(s.id)!;
    const preview = repo.getPreview(s.id);
    const reading = repo.getReadingByCasting(s.id);
    const lineValues = cr.lineValues as LineValue[];
    return {
      id: s.id,
      question: repo.getLatestQuestionContext(s.id) || null,
      method: s.method,
      scene: s.scene,
      lifecycle: s.lifecycle,
      riskStatus: s.riskStatus,
      createdAt: s.createdAt,
      primaryHexagramNumber: cr.primaryHexagramNumber,
      primaryName: locale === "zh-Hans" ? hexagramByNumber(cr.primaryHexagramNumber).chineseName : hexagramByNumber(cr.primaryHexagramNumber).englishName,
      lineValues,
      movingLinePositions: cr.movingLinePositions,
      relatingHexagramNumber: cr.relatingHexagramNumber,
      relatingName: cr.relatingHexagramNumber == null ? null : (locale === "zh-Hans" ? hexagramByNumber(cr.relatingHexagramNumber).chineseName : hexagramByNumber(cr.relatingHexagramNumber).englishName),
      hasPreview: !!preview && preview.status === "completed",
      hasReading: !!reading && reading.status === "completed",
    };
  });
}

export async function loadPostgresEntitlementBalance(
  sql: Sql,
  userId: string,
): Promise<{ available: number; expiringSoon: number }> {
  const rows = await sql`
    select
      coalesce(sum(quantity_available), 0)::integer as available,
      coalesce(sum(case when expires_at < clock_timestamp() + interval '30 days' then quantity_available else 0 end), 0)::integer as expiring_soon
    from entitlement_batches
    where user_id = ${userId}
      and refund_locked = false
      and expires_at > clock_timestamp()
  ` as Array<Record<string, any>>;

  return {
    available: Number(rows[0]?.available ?? 0),
    expiringSoon: Number(rows[0]?.expiring_soon ?? 0),
  };
}

export async function loadEntitlementBalance(
  resolvedUser?: { id: string; email: string } | null,
): Promise<{ available: number; expiringSoon: number }> {
  const user = resolvedUser === undefined ? await getCurrentUser() : resolvedUser;
  if (!user) return { available: 0, expiringSoon: 0 };

  if (process.env.DATABASE_ADAPTER_MODE === "postgres" && process.env.DATABASE_URL) {
    const { getPostgresClient } = await import("@/server/db/client");
    return loadPostgresEntitlementBalance(getPostgresClient(), user.id);
  }

  const batches = repo.getBatches(user.id);
  const now = new Date();
  let available = 0;
  let expiringSoon = 0;
  for (const b of batches) {
    if (b.expiresAt.getTime() > now.getTime()) {
      available += b.quantityAvailable;
      if (b.expiresAt.getTime() - now.getTime() < 30 * 24 * 3600 * 1000) expiringSoon += b.quantityAvailable;
    }
  }
  return { available, expiringSoon };
}

export { evaluateRisk };
