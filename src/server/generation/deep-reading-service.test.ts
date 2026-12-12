import { describe, expect, it, vi } from "vitest";
import type { Sql } from "postgres";
import { createDeepReadingService } from "./deep-reading-service";
import {
  decryptDeepReadingContextSnapshot,
  encryptDeepReadingContextSnapshot,
} from "./deep-reading-snapshot";
import {
  calculateDeepReadingContextSnapshotHash,
  resultIntegrityHmac,
} from "./integrity";
import type { DeepReadingContextSnapshot } from "@/domain/generation/deep-reading-contract";

const TEST_ENV = {
  QUESTION_ENCRYPTION_KEYS: "v1:service-unit-enc-key",
  RESULT_INTEGRITY_KEYS: "v1:service-unit-int-key",
};

const castingId = "50000000-0000-4000-8000-000000000001";

const oldSnapshot: DeepReadingContextSnapshot = {
  schemaVersion: "deep-reading-context-v2",
  coreQuestionAtCast: "我该换工作吗？",
  scene: "career",
  castMethod: "three_coin",
  methodVersion: "three-coin-v1",
  facts: {
    method: "three_coin",
    algorithmVersion: "three-coin-v1",
    classicMappingVersion: "king-wen-v1",
    lineValuesBottomUp: [7, 8, 7, 8, 7, 8],
    primaryHexagramNumber: 11,
    movingLinePositions: [],
    relatingHexagramNumber: null,
    readingVariant: "still_hexagram",
  },
  snapshotAt: "2026-10-25T08:00:00.000Z",
  knowledgeVersion: "quickiching-knowledge-v1",
  risk: { status: "allowed", ruleVersion: "risk-v3", reasonCode: "none" },
  locale: "en",
  knowledge: {
    version: "quickiching-knowledge-v1",
    primary: {
      number: 11,
      name: "Peace",
      chineseName: "泰",
      judgment: "泰：小往大来，吉亨。",
      image: "天地交，泰。",
      interpretation: {
        coreTheme: "Harmony",
        coreMeaning: "Balanced exchange",
        strength: "Flow",
        challenge: "Complacency",
        orientation: "Sustain momentum",
        structureInterpretation: "Heaven below earth",
        transitionTheme: "Balanced change",
        stabilityTheme: "Keep channels open",
      },
    },
    changingLines: [],
    relating: null,
    structuralChange: "No lines change.",
    evidence: [
      { id: "primary.judgment", source: "king_wen_judgment", hexagramNumber: 11, content: "泰：小往大来，吉亨。" },
    ],
  },
};

describe("deepReadingService concurrency lock and locale retry refresh", () => {
  it("acquires pg_advisory_xact_lock before rate-limit count and replaces uncompleted snapshot when retrying with a new locale", async () => {
    const encryptedOld = encryptDeepReadingContextSnapshot(castingId, oldSnapshot, TEST_ENV);
    const oldHash = calculateDeepReadingContextSnapshotHash(oldSnapshot, TEST_ENV);
    const resultHmac = resultIntegrityHmac(oldSnapshot.facts, {
      version: "v1",
      material: "service-unit-int-key",
    });

    const queries: Array<{ sql: string; values: unknown[] }> = [];
    let insertedSnapshotRow: {
      ciphertext: string;
      iv: string;
      authTag: string;
      encryptionKeyVersion: string;
      snapshotHash: string;
    } | null = null;
    let jobSnapshotHash = "";

    const sqlMock = vi.fn(async (parts: TemplateStringsArray, ...values: unknown[]) => {
      const q = parts.join("?").replace(/\s+/g, " ").trim().toLowerCase();
      queries.push({ sql: q, values });
      if (q.startsWith("select id from users")) return [{ id: "user-1" }];
      if (q.includes("from casting_sessions c")) {
        return [{
          id: castingId,
          user_id: "user-1",
          deleted_at: null,
          generation_epoch: 0,
          lifecycle: "revealed",
          risk_status: "allowed",
          scene: "career",
          interpretation_goal: "what_do_i_need_to_see_clearly",
          method: "three_coin",
          line_values: oldSnapshot.facts.lineValuesBottomUp,
          primary_hexagram_number: 11,
          moving_line_positions: [],
          relating_hexagram_number: null,
          algorithm_version: "three-coin-v1",
          classic_mapping_version: "king-wen-v1",
          result_hmac: resultHmac,
          result_hmac_key_version: "v1",
        }];
      }
      if (q.includes("from deep_reading_results")) return [];
      if (q.includes("from generation_jobs j") && q.includes("timeout_at <= clock_timestamp()")) return [];
      if (q.includes("from generation_jobs j") && q.includes("status in ('queued', 'running')")) return [];
      if (q.includes("from deep_reading_context_snapshots")) {
        return [{
          ciphertext: encryptedOld.ciphertext,
          iv: encryptedOld.iv,
          auth_tag: encryptedOld.authTag,
          encryption_key_version: encryptedOld.encryptionKeyVersion,
          snapshot_hash: oldHash,
        }];
      }
      if (q.startsWith("insert into deep_reading_context_snapshots")) {
        insertedSnapshotRow = {
          ciphertext: String(values[1]),
          iv: String(values[2]),
          authTag: String(values[3]),
          encryptionKeyVersion: String(values[4]),
          snapshotHash: String(values[5]),
        };
        return [];
      }
      if (q.includes("select count(*)::integer as count")) return [{ count: 0 }];
      if (q.includes("from entitlement_batches")) {
        return [{ id: "batch-1", expires_at: new Date(Date.now() + 86_400_000).toISOString() }];
      }
      if (q.startsWith("insert into generation_jobs")) {
        jobSnapshotHash = String(values[4]);
        return [];
      }
      return [];
    });
    Object.assign(sqlMock, {
      begin: async (cb: (tx: unknown) => Promise<unknown>) => cb(sqlMock),
    });

    const service = createDeepReadingService({
      sql: sqlMock as unknown as Sql,
      env: TEST_ENV,
      workflowStarter: {
        startDeepReadingWorkflow: async () => ({ runId: "run-1", started: true }),
      },
    });

    const result = await service.requestDeepReading({
      userId: "user-1",
      castingId,
      locale: "zh-Hans",
    });
    expect(result.status).toBe("queued");

    // Verify pg_advisory_xact_lock was acquired before rate-limit count
    const lockIndex = queries.findIndex((q) => q.sql.includes("pg_advisory_xact_lock"));
    const countIndex = queries.findIndex((q) => q.sql.includes("select count(*)::integer as count"));
    expect(lockIndex).toBeGreaterThan(-1);
    expect(countIndex).toBeGreaterThan(lockIndex);
    expect(queries[lockIndex]?.values).toEqual(["deep-reading-write:user-1"]);

    // Verify snapshot was replaced atomically via DELETE + INSERT (never UPDATE)
    const deleteIndex = queries.findIndex((q) => q.sql.startsWith("delete from deep_reading_context_snapshots"));
    const insertIndex = queries.findIndex((q) => q.sql.startsWith("insert into deep_reading_context_snapshots"));
    expect(deleteIndex).toBeGreaterThan(-1);
    expect(insertIndex).toBeGreaterThan(deleteIndex);
    expect(queries.some((q) => q.sql.startsWith("update deep_reading_context_snapshots"))).toBe(false);

    // Verify newly stored snapshot has locale="zh-Hans" and matches generation_jobs.input_snapshot_hash
    expect(insertedSnapshotRow).not.toBeNull();
    const decryptedNew = decryptDeepReadingContextSnapshot(castingId, insertedSnapshotRow!, TEST_ENV);
    expect(decryptedNew.locale).toBe("zh-Hans");
    expect(decryptedNew.coreQuestionAtCast).toBe("我该换工作吗？");
    expect(insertedSnapshotRow!.snapshotHash).toBe(calculateDeepReadingContextSnapshotHash(decryptedNew, TEST_ENV));
    expect(jobSnapshotHash).toBe(insertedSnapshotRow!.snapshotHash);
  });
});
