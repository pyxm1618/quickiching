import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { databaseSchema } from "@/server/db/schema";
import { encryptQuestionForStorage } from "./question-crypto";
import { decryptDeepReadingContextSnapshot } from "./deep-reading-snapshot";
import { calculateDeepReadingContextSnapshotHash, calculateDeepReadingResultIntegrity, resultIntegrityHmac } from "./integrity";
import type { DeterministicFacts } from "@/domain/generation/schemas";
import { createDeepReadingService, DeepReadingService } from "./deep-reading-service";
import { PostgresRefundRepository } from "@/server/refunds/postgres-refund-repository";
import { loadMyReadings, loadPostgresEntitlementBalance } from "@/server/loaders";
import { closeCommercialDatabaseConnection } from "@/server/db/client";
import { encryptJsonWithKeyMaterial } from "@/lib/crypto";
import { buildDeepReadingKnowledgeBundle } from "./deep-reading-knowledge";
import { normalizeDeepReadingViewModel } from "@/domain/generation/deep-reading-view-model";
import type { StoredDeepReadingContextSnapshot } from "@/domain/generation/deep-reading-history";
import { deepReadingWorkflow, type DeepReadingWorkflowInput } from "@/server/workflows/deep-reading-workflow";
import type { DeepReadingProvider, OutputReviewer } from "./types";

const workflowProviderStub = vi.hoisted(() => ({
  provider: null as DeepReadingProvider | null,
  reviewer: null as OutputReviewer | null,
}));

vi.mock("@/server/generation/ai-sdk-provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/generation/ai-sdk-provider")>();
  return {
    ...actual,
    createAiSdkDeepReadingProvider: vi.fn(async (...args: Parameters<typeof actual.createAiSdkDeepReadingProvider>) => {
      if (workflowProviderStub.provider) return workflowProviderStub.provider;
      return actual.createAiSdkDeepReadingProvider(...args);
    }),
    createAiSdkOutputReviewer: vi.fn(async (...args: Parameters<typeof actual.createAiSdkOutputReviewer>) => {
      if (workflowProviderStub.reviewer) return workflowProviderStub.reviewer;
      return actual.createAiSdkOutputReviewer(...args);
    }),
  };
});

const databaseURL = process.env.TEST_DATABASE_URL;
if (!databaseURL) throw new Error("TEST_DATABASE_URL is required for PostgreSQL integration tests");

const sql = postgres(databaseURL, { max: 8, prepare: false });
const db = drizzle(sql, { schema: databaseSchema });
const integrationEnv = {
  NODE_ENV: "test",
  QUESTION_ENCRYPTION_KEYS: "v1:deep-reading-question-fixture-key",
  RESULT_INTEGRITY_KEYS: "v1:deep-reading-result-fixture-key",
};
const castFacts: DeterministicFacts = {
  method: "three_coin",
  algorithmVersion: "three-coin-v1",
  classicMappingVersion: "king-wen-v1",
  lineValuesBottomUp: [7, 8, 7, 8, 7, 8],
  primaryHexagramNumber: 11,
  movingLinePositions: [],
  relatingHexagramNumber: null,
  readingVariant: "still_hexagram",
};
const manualCastFacts: DeterministicFacts = {
  ...castFacts,
  method: "manual",
  algorithmVersion: "manual-cast-v1",
  lineValuesBottomUp: [7, 7, 7, 7, 7, 7],
  primaryHexagramNumber: 1,
};


async function seedCastFacts(castingId: string, now: string, facts = castFacts, methodCalculation: postgres.JSONValue = { coins: [2, 2, 3] }) {
  const key = { version: "v1", material: "deep-reading-result-fixture-key" };
  const resultHmac = resultIntegrityHmac(facts, key);
  await sql`
    insert into cast_results (
      casting_id, line_values, primary_hexagram_number, moving_line_positions, relating_hexagram_number,
      method_calculation, algorithm_version, classic_mapping_version, result_hmac, result_hmac_key_version, created_at
    ) values (
      ${castingId}, ${facts.lineValuesBottomUp}, ${facts.primaryHexagramNumber}, ${facts.movingLinePositions}, ${facts.relatingHexagramNumber},
      ${JSON.stringify(methodCalculation)}::jsonb, ${facts.algorithmVersion}, ${facts.classicMappingVersion}, ${resultHmac}, 'v1', ${now}
    )
  `;
}

async function seedQuestionVersion(castingId: string, question: string, now: string) {
  const questionVersionId = randomUUID();
  const encrypted = encryptQuestionForStorage({ castingId, questionVersionId, question }, integrationEnv);
  await sql`
    insert into question_versions (
      id, casting_id, version_number, ciphertext, iv, auth_tag, encryption_key_version,
      fingerprint_key_version, fingerprint, created_reason, created_at
    ) values (
      ${questionVersionId}, ${castingId}, 1, ${encrypted.ciphertext}, ${encrypted.iv}, ${encrypted.authTag},
      ${encrypted.encryptionKeyVersion}, 'v1', 'fixture-fingerprint', 'initial_cast', ${now}
    )
  `;
}

async function seedDeepReadingCandidateWithCredit(
  userId: string,
  method: DeterministicFacts["method"] = "three_coin",
  manualMode: "line-values" | "primary-changing" = "line-values",
  expiringSoon = false,
  sealedFacts?: DeterministicFacts,
) {
  const orderId = randomUUID();
  const batchId = randomUUID();
  const castingId = randomUUID();
  const now = new Date().toISOString();
  await sql`
    insert into users (id, name, email, email_verified, created_at, updated_at)
    values (${userId}, 'Timeout User', ${`${userId}@example.com`}, true, ${now}, ${now})
    on conflict (id) do nothing
  `;
  await sql`
    insert into payment_orders (
      id, user_id, product_key, quantity, amount_minor, currency, request_id,
      provider, provider_environment, provider_product_id, provider_order_id, provider_payment_id,
      status, paid_at, created_at, updated_at
    ) values (${orderId}, ${userId}, 'one', 1, 299, 'USD', ${`req-${orderId}`}, 'waffo', 'test', 'prod-1', ${`ord-${orderId}`}, ${`pay-${orderId}`}, 'paid', ${now}, ${now}, ${now})
  `;
  await sql`
    insert into entitlement_batches (
      id, user_id, order_id, quantity_total, quantity_available, quantity_reserved, quantity_consumed, quantity_revoked, expires_at, created_at, updated_at
    ) values (${batchId}, ${userId}, ${orderId}, 1, 1, 0, 0, 0, case when ${expiringSoon} then now() + interval '10 days' else now() + interval '12 months' end, ${now}, ${now})
  `;
  await sql`
    insert into casting_sessions (id, user_id, method, lifecycle, risk_status, scene, interpretation_goal, created_at, updated_at)
    values (${castingId}, ${userId}, ${sealedFacts?.method ?? method}, 'revealed', 'allowed', 'career', 'guidance', ${now}, ${now})
  `;
  const facts = sealedFacts ?? (method === "manual" ? manualCastFacts : { ...castFacts, method });
  const methodCalculation = method === "manual"
    ? manualMode === "primary-changing"
      ? {
          kind: "manual",
          version: "manual-cast-v1",
          mode: "primary-changing",
          primaryHexagramNumber: facts.primaryHexagramNumber,
          changingLines: facts.movingLinePositions,
        }
      : { kind: "manual", version: "manual-cast-v1", mode: "line-values" }
    : { coins: [2, 2, 3] };
  await seedCastFacts(castingId, now, facts, methodCalculation);
  await seedQuestionVersion(castingId, "What should I focus on in this transition?", now);
  return { orderId, batchId, castingId, facts };
}

// Synthetic contract fixtures in the temporary PostgreSQL cluster only. No
// provider call, production grant or application generation request is used.
async function seedDeliveredHistoricalReading(kind: "mei-v3" | "three-coin-v2", tamperedSnapshotHash = false) {
  const userId = `historical-${randomUUID()}`;
  const method = kind === "mei-v3" ? "mei_hua_current_time" : "three_coin";
  const algorithmVersion = kind === "mei-v3" ? "mei-hua-gregorian-current-time-v2" : "three-coin-v1";
  const facts = { method, algorithmVersion, classicMappingVersion: "king-wen-v1",
    lineValuesBottomUp: [8, 6, 8, 8, 8, 8], primaryHexagramNumber: 2, movingLinePositions: [2], relatingHexagramNumber: 7, readingVariant: "standard" as const };
  const fixture = await seedDeepReadingCandidateWithCredit(userId, "three_coin", "line-values", false, facts as DeterministicFacts);
  const { castingId, batchId, orderId } = fixture;
  const jobId = randomUUID();
  const reservationId = randomUUID();
  // Knowledge lookup depends on the six sealed lines, not on generating or
  // converting a historical casting method. The stored facts stay unchanged.
  const knowledge = await buildDeepReadingKnowledgeBundle({ ...facts, method: "three_coin" } as DeterministicFacts);
  const snapshot = {
    schemaVersion: kind === "mei-v3" ? "deep-reading-context-v2" : "deep-reading-context-v1",
    coreQuestionAtCast: "What should I focus on in this transition?", scene: "career", castMethod: method, methodVersion: algorithmVersion,
    facts, snapshotAt: "2026-10-31T06:25:27.538Z", knowledgeVersion: knowledge.version,
    risk: { status: "allowed", ruleVersion: "risk-v3", reasonCode: "none" }, knowledge,
    ...(kind === "mei-v3" ? { locale: "en" } : { context: { contextNotes: "I am considering a reversible next step in this transition.",
      options: [], constraints: [], concerns: [], interpretationGoal: "what_do_i_need_to_see_clearly", locale: "en" } }),
  } as StoredDeepReadingContextSnapshot;
  const text = "The next step should depend on dependable commitments and observable conditions, not assumptions about another person's future choices.";
  const output = { schemaVersion: kind === "mei-v3" ? "deep-reading-v3" : "deep-reading-v2", readingVariant: "standard",
    directAnswer: text, uncertaintyAndBoundaries: text, interpretiveBasisReferences: [{ evidenceId: knowledge.evidence[0].id }],
    disclaimer: "Use this report as reflective guidance, not a certain prediction or professional advice.",
    ...(kind === "mei-v3" ? { whyThisReading: text, whatMattersMost: ["Check dependable support before committing to a larger change."], whatToDoNext: ["Choose one reversible action and review the evidence it provides."] }
      : { situationMapping: text, keyTensions: ["Check dependable support before committing to a larger change."], conditionalDirection: text,
        signalsToWatch: ["Look for concrete commitments and observable follow-through."], practicalReflection: text }),
  };
  const encrypted = encryptJsonWithKeyMaterial(snapshot, "deep-reading-context-snapshot", "v1", "deep-reading-question-fixture-key", castingId);
  const snapshotHash = calculateDeepReadingContextSnapshotHash(snapshot, integrationEnv);
  const reportMac = calculateDeepReadingResultIntegrity({ castingId, jobId, reservationId, output, facts: facts as DeterministicFacts,
    schemaVersion: output.schemaVersion, promptVersion: "history-fixture", provider: "fixture", model: "fixture" }, integrationEnv);
  await sql.begin(async (tx) => {
    await tx`insert into deep_reading_context_snapshots (casting_id, ciphertext, iv, auth_tag, encryption_key_version, snapshot_hash)
      values (${castingId}, ${encrypted.data}, ${encrypted.iv}, ${encrypted.tag}, 'v1', ${tamperedSnapshotHash ? "tampered-history-mac" : snapshotHash})`;
    await tx`insert into generation_jobs (id, casting_id, kind, status, generation_epoch, idempotency_key, input_snapshot_hash, timeout_at)
      values (${jobId}, ${castingId}, 'deep_reading', 'running', 0, ${`history:${jobId}`}, ${snapshotHash}, clock_timestamp() - interval '1 day')`;
    await tx`insert into entitlement_reservations (id, batch_id, user_id, casting_id, job_id, status, lease_token, lease_expires_at, expires_at)
      values (${reservationId}, ${batchId}, ${userId}, ${castingId}, ${jobId}, 'reserved', ${randomUUID()}, clock_timestamp() + interval '5 minutes', clock_timestamp() + interval '1 year')`;
    await tx`insert into generation_output_reviews (id, job_id, casting_id, kind, status, reason_codes, reviewer_model_version, schema_valid, safety_pass, fact_consistency_pass)
      values (${randomUUID()}, ${jobId}, ${castingId}, 'deep_reading', 'pass', '[]'::jsonb, 'reviewer-v1', 'true', 'true', 'true')`;
    await tx`insert into deep_reading_results (casting_id, job_id, reservation_id, output, schema_version, prompt_version, provider, model, integrity_hash, integrity_key_version)
      values (${castingId}, ${jobId}, ${reservationId}, ${JSON.stringify(output)}::jsonb, ${output.schemaVersion}, 'history-fixture', 'fixture', 'fixture', ${reportMac.hmac}, ${reportMac.version})`;
    await tx`update generation_jobs set status='completed', completed_at=clock_timestamp() where id=${jobId}`;
    await tx`update entitlement_reservations set status='consumed', lease_token=null, lease_expires_at=null where id=${reservationId}`;
    await tx`update entitlement_batches set quantity_available=0, quantity_consumed=1 where id=${batchId}`;
    await tx`insert into entitlement_ledger (id, batch_id, order_id, action, quantity, business_key)
      values (${randomUUID()}, ${batchId}, ${orderId}, 'consume', 1, ${`consume:${reservationId}`})`;
    await tx`insert into workflow_runs (id, workflow_name, idempotency_key, entity_type, entity_id, status)
      values (${randomUUID()}, 'deep_reading', ${`history:${jobId}`}, 'casting', ${castingId}, 'completed')`;
  });
  return { userId, castingId, batchId, snapshot, output };
}

async function historicalReadingState(castingId: string, batchId: string) {
  return (await sql`select to_jsonb(c) as session, to_jsonb(r) as cast_result, to_jsonb(d) as report, to_jsonb(s) as snapshot,
    to_jsonb(j) as job, to_jsonb(e) as reservation, to_jsonb(b) as batch,
    (select jsonb_agg(l order by l.id) from entitlement_ledger l where l.batch_id=${batchId}) as ledger,
    (select jsonb_agg(w order by w.id) from workflow_runs w where w.entity_id=${castingId}) as workflows,
    (select count(*)::int from generation_jobs where casting_id=${castingId}) as jobs,
    (select count(*)::int from entitlement_reservations where casting_id=${castingId}) as reservations
    from casting_sessions c join cast_results r on r.casting_id=c.id join deep_reading_results d on d.casting_id=c.id
    join deep_reading_context_snapshots s on s.casting_id=c.id join generation_jobs j on j.id=d.job_id
    join entitlement_reservations e on e.id=d.reservation_id join entitlement_batches b on b.id=e.batch_id
    where c.id=${castingId}`)[0];
}

describe("CP5C Paid Deep Reading Service & Entitlement Flow (PostgreSQL)", () => {
  let deepReadingService: DeepReadingService;
  const userOneId = "cp5-deep-user-1";
  const userTwoId = "cp5-deep-user-2";
  const userZeroId = "cp5-deep-user-zero";

  it.each(["three_coin", "yarrow_stalk", "mei_hua_number_time", "manual"] as const)("derives a sealed %s snapshot with default English and one reservation", async (method) => {
    const userId = `method-${randomUUID()}`;
    const { castingId, facts } = await seedDeepReadingCandidateWithCredit(userId, method);
    const result = await deepReadingService.requestDeepReading({ userId, castingId });
    expect(result.status).toBe("queued");
    expect(result.creditReservationCreated).toBe(true);
    const restored = await deepReadingService.getDeepReadingStatus({ userId, castingId });
    expect(restored.snapshot).toMatchObject({ schemaVersion: "deep-reading-context-v2", castMethod: method, locale: "en", facts });
    expect(restored.snapshot).not.toHaveProperty("context");
    expect(restored.snapshot?.knowledge.evidence.length).toBeGreaterThan(0);
    const retry = await deepReadingService.requestDeepReading({ userId, castingId, locale: "zh-Hans" });
    expect(retry.jobId).toBe(result.jobId);
    expect(retry.creditReservationCreated).toBe(false);
  });


  it("rejects a new Deep Reading reservation once refund provider dispatch owns the source entitlement", async () => {
    const userId = `refund-held-${randomUUID()}`;
    const fixture = await seedDeepReadingCandidateWithCredit(userId);
    const refunds = new PostgresRefundRepository(sql);
    const intent = await refunds.apply({
      userId,
      orderId: fixture.orderId,
      reason: "Refund before reading",
      now: new Date(),
    });
    await refunds.decide({
      refundId: intent.id,
      action: "approve",
      operatorId: "approver-test",
      now: new Date(),
    });
    await expect(refunds.claimProviderDispatch(
      intent.id,
      "dispatcher-test",
      new Date(),
    )).resolves.toMatchObject({ mode: "dispatch" });

    await expect(deepReadingService.requestDeepReading({
      userId,
      castingId: fixture.castingId,
      locale: "en",
    })).rejects.toThrow("INSUFFICIENT_CREDITS");

    const rows = await sql<Array<{
      refund_locked: boolean;
      available: number;
      reserved: number;
      reservations: number;
    }>>`
      select b.refund_locked, b.quantity_available::int as available,
        b.quantity_reserved::int as reserved,
        (select count(*)::int from entitlement_reservations er
          where er.batch_id = b.id and er.status = 'reserved') as reservations
      from entitlement_batches b where b.id = ${fixture.batchId}
    `;
    expect(rows[0]).toEqual({
      refund_locked: true,
      available: 1,
      reserved: 0,
      reservations: 0,
    });
  });

  it("keeps displayed balance aligned with refund-lock spendability and mixed batches", async () => {
    const userId = `refund-balance-${randomUUID()}`;
    const fixture = await seedDeepReadingCandidateWithCredit(
      userId,
      "three_coin",
      "line-values",
      true,
    );

    expect(await loadPostgresEntitlementBalance(sql, userId)).toEqual({
      available: 1,
      expiringSoon: 1,
    });

    const refunds = new PostgresRefundRepository(sql);
    const intent = await refunds.apply({
      userId,
      orderId: fixture.orderId,
      reason: "Refund balance consistency",
      now: new Date(),
    });
    await refunds.decide({
      refundId: intent.id,
      action: "approve",
      operatorId: "approver-test",
      now: new Date(),
    });
    await refunds.claimProviderDispatch(intent.id, "dispatcher-test", new Date());

    expect(await loadPostgresEntitlementBalance(sql, userId)).toEqual({
      available: 0,
      expiringSoon: 0,
    });
    await expect(deepReadingService.requestDeepReading({
      userId,
      castingId: fixture.castingId,
      locale: "en",
    })).rejects.toThrow("INSUFFICIENT_CREDITS");

    const spendableOrderId = randomUUID();
    const spendableBatchId = randomUUID();
    const now = new Date().toISOString();
    await sql`
      insert into payment_orders (
        id, user_id, product_key, quantity, amount_minor, currency, request_id,
        provider, provider_environment, provider_product_id, provider_order_id, provider_payment_id,
        status, paid_at, created_at, updated_at
      ) values (
        ${spendableOrderId}, ${userId}, 'one', 1, 299, 'USD', ${`req-${spendableOrderId}`},
        'waffo', 'test', 'prod-1', ${`ord-${spendableOrderId}`}, ${`pay-${spendableOrderId}`},
        'paid', ${now}, ${now}, ${now}
      )
    `;
    await sql`
      insert into entitlement_batches (
        id, user_id, order_id, quantity_total, quantity_available, quantity_reserved,
        quantity_consumed, quantity_revoked, expires_at, created_at, updated_at
      ) values (
        ${spendableBatchId}, ${userId}, ${spendableOrderId}, 1, 1, 0, 0, 0,
        clock_timestamp() + interval '12 months', ${now}, ${now}
      )
    `;

    expect(await loadPostgresEntitlementBalance(sql, userId)).toEqual({
      available: 1,
      expiringSoon: 0,
    });
    await expect(deepReadingService.requestDeepReading({
      userId,
      castingId: fixture.castingId,
      locale: "en",
    })).resolves.toMatchObject({
      status: "queued",
      creditReservationCreated: true,
    });
  });

  it("serializes concurrent refund dispatch against the real Deep Reading reservation transaction", async () => {
    const userId = `refund-race-${randomUUID()}`;
    const fixture = await seedDeepReadingCandidateWithCredit(userId);
    const refunds = new PostgresRefundRepository(sql);
    const intent = await refunds.apply({
      userId,
      orderId: fixture.orderId,
      reason: "Concurrent refund",
      now: new Date(),
    });
    await refunds.decide({
      refundId: intent.id,
      action: "approve",
      operatorId: "approver-test",
      now: new Date(),
    });

    const results = await Promise.allSettled([
      deepReadingService.requestDeepReading({
        userId,
        castingId: fixture.castingId,
        locale: "en",
      }),
      refunds.claimProviderDispatch(intent.id, "dispatcher-test", new Date()),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);

    const rows = await sql<Array<{
      refund_status: string;
      provider_write_state: string;
      refund_locked: boolean;
      available: number;
      reserved: number;
      reservations: number;
      reserve_ledger_count: number;
    }>>`
      select r.status as refund_status, r.provider_write_state,
        b.refund_locked, b.quantity_available::int as available,
        b.quantity_reserved::int as reserved,
        (select count(*)::int from entitlement_reservations er
          where er.batch_id = b.id and er.status = 'reserved') as reservations,
        (select count(*)::int from entitlement_ledger l
          where l.batch_id = b.id and l.action = 'reserve') as reserve_ledger_count
      from refund_intents r
      join entitlement_batches b on b.order_id = r.order_id
      where r.id = ${intent.id}
    `;
    const state = rows[0];
    expect(state).toBeDefined();

    const refundWon = state?.provider_write_state === "dispatched";
    if (refundWon) {
      expect(state).toEqual({
        refund_status: "processing",
        provider_write_state: "dispatched",
        refund_locked: true,
        available: 1,
        reserved: 0,
        reservations: 0,
        reserve_ledger_count: 0,
      });
      const reading = results[0];
      expect(reading.status).toBe("rejected");
      if (reading.status === "rejected") {
        expect(reading.reason).toBeInstanceOf(Error);
        expect((reading.reason as Error).message).toBe("INSUFFICIENT_CREDITS");
      }
    } else {
      expect(state).toEqual({
        refund_status: "manual_review",
        provider_write_state: "not_started",
        refund_locked: false,
        available: 0,
        reserved: 1,
        reservations: 1,
        reserve_ledger_count: 1,
      });
      const dispatch = results[1];
      expect(dispatch.status).toBe("rejected");
      if (dispatch.status === "rejected") {
        expect(dispatch.reason).toBeInstanceOf(Error);
        expect((dispatch.reason as Error).message).toBe("REFUND_ENTITLEMENTS_NOT_FULLY_AVAILABLE");
      }
    }
  });

  it.each(["line-values", "primary-changing"] as const)("accepts persisted Manual %s casts for Deep Reading with one idempotent reservation", async (manualMode) => {
    const userId = `manual-${manualMode}-${randomUUID()}`;
    const { castingId, facts } = await seedDeepReadingCandidateWithCredit(userId, "manual", manualMode);

    const result = await deepReadingService.requestDeepReading({ userId, castingId, locale: "en" });
    expect(result.status).toBe("queued");
    expect(result.creditReservationCreated).toBe(true);

    const restored = await deepReadingService.getDeepReadingStatus({ userId, castingId });
    expect(restored.snapshot).toMatchObject({
      schemaVersion: "deep-reading-context-v2",
      castMethod: "manual",
      facts: { ...facts, method: "manual", algorithmVersion: "manual-cast-v1" },
    });
    expect(restored.snapshot?.knowledge.evidence.length).toBeGreaterThan(0);

    const reservationsBeforeRetry = await sql`
      select count(*)::integer as count from entitlement_reservations where casting_id = ${castingId}
    ` as Array<{ count: number }>;
    expect(reservationsBeforeRetry[0]?.count).toBe(1);

    const retry = await deepReadingService.requestDeepReading({ userId, castingId, locale: "zh-Hans" });
    expect(retry.jobId).toBe(result.jobId);
    expect(retry.creditReservationCreated).toBe(false);

    const reservationsAfterRetry = await sql`
      select count(*)::integer as count from entitlement_reservations where casting_id = ${castingId}
    ` as Array<{ count: number }>;
    expect(reservationsAfterRetry[0]?.count).toBe(1);
  });


  beforeAll(async () => {
    await migrate(db, { migrationsFolder: "drizzle" });
    deepReadingService = createDeepReadingService({
      sql,
      env: integrationEnv,
      workflowStarter: {
        startDeepReadingWorkflow: async () => ({ runId: "mock-run-1", started: true }),
      },
    });

    const now = new Date().toISOString();
    await sql`
      insert into users (id, name, email, email_verified, created_at, updated_at)
      values
        (${userOneId}, 'Deep User 1', 'deep1@example.com', true, ${now}, ${now}),
        (${userTwoId}, 'Deep User 2', 'deep2@example.com', true, ${now}, ${now}),
        (${userZeroId}, 'Deep User Zero', 'zero@example.com', true, ${now}, ${now})
      on conflict (id) do nothing
    `;
  });

  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it("reserves entitlement credit atomically and starts deep reading workflow (NEG-07, NEG-08)", async () => {
    const orderId = randomUUID();
    const batchId = randomUUID();
    const castingId = randomUUID();
    const now = new Date().toISOString();

    // 1. Grant 1 credit to userOne
    await sql`
      insert into payment_orders (
        id, user_id, product_key, quantity, amount_minor, currency, request_id,
        provider, provider_environment, provider_product_id, provider_order_id, provider_payment_id,
        status, paid_at, created_at, updated_at
      ) values (${orderId}, ${userOneId}, 'one', 1, 299, 'USD', ${`req-${orderId}`}, 'waffo', 'test', 'prod-1', ${`ord-${orderId}`}, ${`pay-${orderId}`}, 'paid', ${now}, ${now}, ${now})
    `;
    await sql`
      insert into entitlement_batches (
        id, user_id, order_id, quantity_total, quantity_available, quantity_reserved, quantity_consumed, quantity_revoked, expires_at, created_at, updated_at
      ) values (${batchId}, ${userOneId}, ${orderId}, 1, 1, 0, 0, 0, now() + interval '12 months', ${now}, ${now})
    `;

    // 2. Create casting session for userOne
    await sql`
      insert into casting_sessions (id, user_id, method, lifecycle, risk_status, scene, interpretation_goal, created_at, updated_at)
      values (${castingId}, ${userOneId}, 'three_coin', 'revealed', 'allowed', 'career', 'guidance', ${now}, ${now})
    `;
    await seedCastFacts(castingId, now);
    await seedQuestionVersion(castingId, "What should I focus on in this transition?", now);

    // 3. Request deep reading
    const result = await deepReadingService.requestDeepReading({
      userId: userOneId,
      castingId,
      locale: "en",
    });

    expect(result.status).toBe("queued");
    expect(result.jobId).toBeDefined();
    expect(result.reservationId).toBeDefined();

    const retry = await deepReadingService.requestDeepReading({
      userId: userOneId,
      castingId,
      locale: "en",
    });
    expect(retry.status).toBe("queued");
    expect(retry.jobId).toBe(result.jobId);
    expect(retry.reservationId).toBe(result.reservationId);

    const restored = await deepReadingService.getDeepReadingStatus({ userId: userOneId, castingId });
    expect(restored).toMatchObject({
      status: "queued",
      snapshot: {
        coreQuestionAtCast: "What should I focus on in this transition?",
        locale: "en",
        facts: castFacts,
      },
    });
    expect(restored).not.toHaveProperty("availableCredits");

    await sql`update generation_jobs set status = 'running', updated_at = clock_timestamp() where id = ${result.jobId}`;
    const running = await deepReadingService.getDeepReadingStatus({ userId: userOneId, castingId });
    expect(running.status).toBe("running");
    expect(running).not.toHaveProperty("availableCredits");

    // Verify batch reserved
    const batchRows = await sql<{ quantity_available: number; quantity_reserved: number }[]>`
      select quantity_available, quantity_reserved from entitlement_batches where id = ${batchId}
    `;
    expect(batchRows[0]?.quantity_available).toBe(0);
    expect(batchRows[0]?.quantity_reserved).toBe(1);

    // Verify reservation created
    const resRows = await sql<{ status: string; user_id: string }[]>`
      select status, user_id from entitlement_reservations where id = ${result.reservationId}
    `;
    expect(resRows[0]?.status).toBe("reserved");
    expect(resRows[0]?.user_id).toBe(userOneId);
  });

  it("lazily times out expired jobs, releases the reservation once, and remains idempotent", async () => {
    const userId = `cp5-timeout-${randomUUID()}`;
    const { batchId, castingId } = await seedDeepReadingCandidateWithCredit(userId);
    const requested = await deepReadingService.requestDeepReading({
      userId,
      castingId,
      locale: "en",
    });
    expect(requested.status).toBe("queued");

    await sql`update generation_jobs set timeout_at = clock_timestamp() - interval '1 minute' where id = ${requested.jobId}`;

    const first = await deepReadingService.getDeepReadingStatus({ userId, castingId });
    expect(first).toEqual({ status: "timed_out", errorCode: "GENERATION_TIMEOUT", availableCredits: 1 });

    const jobRows = await sql<{ status: string }[]>`select status from generation_jobs where id = ${requested.jobId}`;
    expect(jobRows[0]?.status).toBe("timed_out");
    const reservationRows = await sql<{ status: string }[]>`select status from entitlement_reservations where id = ${requested.reservationId}`;
    expect(reservationRows[0]?.status).toBe("released");
    const batchRows = await sql<{ quantity_available: number; quantity_reserved: number }[]>`
      select quantity_available, quantity_reserved from entitlement_batches where id = ${batchId}
    `;
    expect(batchRows[0]).toMatchObject({ quantity_available: 1, quantity_reserved: 0 });
    const releaseRows = await sql<{ count: number }[]>`
      select count(*)::int as count from entitlement_ledger where business_key = ${`release:${requested.reservationId}`}
    `;
    expect(releaseRows[0]?.count).toBe(1);

    const second = await deepReadingService.getDeepReadingStatus({ userId, castingId });
    expect(second).toEqual({ status: "timed_out", errorCode: "GENERATION_TIMEOUT", availableCredits: 1 });
    const releaseRowsAfterRetry = await sql<{ count: number }[]>`
      select count(*)::int as count from entitlement_ledger where business_key = ${`release:${requested.reservationId}`}
    `;
    expect(releaseRowsAfterRetry[0]?.count).toBe(1);
    const batchRowsAfterRetry = await sql<{ quantity_available: number; quantity_reserved: number }[]>`
      select quantity_available, quantity_reserved from entitlement_batches where id = ${batchId}
    `;
    expect(batchRowsAfterRetry[0]).toMatchObject({ quantity_available: 1, quantity_reserved: 0 });
  });

  it.each(["three_coin", "manual"] as const)("returns authoritative credits after a failed %s workflow start releases the reservation", async (method) => {
    const userId = `cp5-failed-${method}-${randomUUID()}`;
    const { batchId, castingId } = await seedDeepReadingCandidateWithCredit(userId, method);
    const failingService = createDeepReadingService({
      sql,
      env: integrationEnv,
      workflowStarter: {
        startDeepReadingWorkflow: async () => ({ runId: "mock-failed-run", started: false }),
      },
    });

    await expect(failingService.requestDeepReading({
      userId,
      castingId,
      locale: "en",
    })).rejects.toThrow("WORKFLOW_START_FAILED");

    const status = await failingService.getDeepReadingStatus({ userId, castingId });
    expect(status).toEqual({
      status: "failed",
      errorCode: "WORKFLOW_START_FAILED",
      availableCredits: 1,
    });

    const reservationRows = await sql<{ status: string }[]>`
      select status from entitlement_reservations
      where casting_id = ${castingId}
      order by created_at desc limit 1
    `;
    expect(reservationRows[0]?.status).toBe("released");
    const batchRows = await sql<{ quantity_available: number; quantity_reserved: number }[]>`
      select quantity_available, quantity_reserved from entitlement_batches where id = ${batchId}
    `;
    expect(batchRows[0]).toMatchObject({ quantity_available: 1, quantity_reserved: 0 });
  });
  it("does not time out a completed Deep Reading and returns its stored snapshot", async () => {
    const userId = `cp5-completed-${randomUUID()}`;
    const { batchId, castingId } = await seedDeepReadingCandidateWithCredit(userId);
    const requested = await deepReadingService.requestDeepReading({ userId, castingId, locale: "en" });
    await sql`
      update generation_jobs
      set status = 'running', updated_at = clock_timestamp()
      where id = ${requested.jobId}
    `;
    await sql`
      insert into generation_output_reviews (
        id, job_id, casting_id, kind, status, reason_codes,
        reviewer_model_version, schema_valid, safety_pass, fact_consistency_pass, created_at
      ) values (
        ${randomUUID()}, ${requested.jobId}, ${castingId}, 'deep_reading', 'pass', '[]'::jsonb,
        'reviewer-v1', 'true', 'true', 'true', clock_timestamp()
      )
    `;
    await sql`
      insert into deep_reading_results (
        casting_id, job_id, reservation_id, output, schema_version, prompt_version,
        provider, model, integrity_hash, integrity_key_version, persisted_at
      ) values (
        ${castingId}, ${requested.jobId}, ${requested.reservationId}, '{"summary":"done"}'::jsonb,
        'test-v1', 'test-prompt', 'test', 'test-model', 'test-hash', 'v1', clock_timestamp()
      )
    `;
    await sql`
      update entitlement_reservations
      set status = 'consumed', lease_token = null, lease_expires_at = null, updated_at = clock_timestamp()
      where id = ${requested.reservationId}
    `;
    await sql`
      update entitlement_batches
      set quantity_reserved = 0, quantity_consumed = 1, updated_at = clock_timestamp()
      where id = ${batchId}
    `;
    await sql`
      update generation_jobs
      set status = 'completed', completed_at = clock_timestamp(),
          timeout_at = clock_timestamp() - interval '1 minute', updated_at = clock_timestamp()
      where id = ${requested.jobId}
    `;

    const status = await deepReadingService.getDeepReadingStatus({ userId, castingId });
    expect(status.status).toBe("completed");
    expect(status.output).toEqual({ summary: "done" });
    expect(status.snapshot?.coreQuestionAtCast).toBe("What should I focus on in this transition?");
    const reservationRows = await sql<{ status: string }[]>`select status from entitlement_reservations where id = ${requested.reservationId}`;
    expect(reservationRows[0]?.status).toBe("consumed");
    const releaseRows = await sql<{ count: number }[]>`
      select count(*)::int as count from entitlement_ledger where business_key = ${`release:${requested.reservationId}`}
    `;
    expect(releaseRows[0]?.count).toBe(0);
  });

  it.each(["mei-v3", "three-coin-v2"] as const)("reads delivered historical %s using real PostgreSQL with no writes, new jobs or credit changes", async (kind) => {
    const fixture = await seedDeliveredHistoricalReading(kind);
    const before = await historicalReadingState(fixture.castingId, fixture.batchId);
    const start = vi.fn();
    await sql.begin("read only", async (tx) => {
      const reader = createDeepReadingService({ sql: tx as unknown as postgres.Sql, env: integrationEnv,
        workflowStarter: { startDeepReadingWorkflow: start } });
      const first = await reader.getDeepReadingStatus(fixture);
      expect(first).toMatchObject({ status: "completed", snapshot: fixture.snapshot, output: fixture.output, availableCredits: 0 });
      expect(normalizeDeepReadingViewModel(first.output, first.snapshot)?.sourceSchemaVersion).toBe(fixture.output.schemaVersion);
      await expect(reader.getDeepReadingStatus(fixture)).resolves.toEqual(first);
      await expect(reader.getDeepReadingStatus({ userId: userOneId, castingId: fixture.castingId })).rejects.toThrow("CASTING_NOT_FOUND");
    });
    try {
      vi.stubEnv("DATABASE_ADAPTER_MODE", "postgres");
      vi.stubEnv("DATABASE_URL", databaseURL);
      vi.stubEnv("QUESTION_ENCRYPTION_KEYS", integrationEnv.QUESTION_ENCRYPTION_KEYS);
      vi.stubEnv("RESULT_INTEGRITY_KEYS", integrationEnv.RESULT_INTEGRITY_KEYS);
      const readings = await loadMyReadings({ id: fixture.userId, email: "history@example.test" });
      expect(readings).toHaveLength(1);
      expect(readings[0]).toMatchObject({ id: fixture.castingId, method: fixture.snapshot.castMethod,
        primaryHexagramNumber: 2, movingLinePositions: [2], relatingHexagramNumber: 7, lineValues: [8, 6, 8, 8, 8, 8], hasReading: true });
      expect(readings[0].question).toBe(fixture.snapshot.coreQuestionAtCast);
    } finally {
      vi.unstubAllEnvs();
      await closeCommercialDatabaseConnection();
    }
    await expect(deepReadingService.requestDeepReading(fixture)).rejects.toThrow();
    expect(start).not.toHaveBeenCalled();
    expect(await historicalReadingState(fixture.castingId, fixture.batchId)).toEqual(before);
  });

  it("rejects a historical snapshot with a modified stored MAC in real PostgreSQL", async () => {
    const fixture = await seedDeliveredHistoricalReading("mei-v3", true);
    await expect(sql`update deep_reading_context_snapshots set snapshot_hash='another-mac' where casting_id=${fixture.castingId}`)
      .rejects.toThrow("DEEP_READING_CONTEXT_SNAPSHOT_IMMUTABLE");
    const before = await historicalReadingState(fixture.castingId, fixture.batchId);
    await sql.begin("read only", async (tx) => {
      const reader = createDeepReadingService({ sql: tx as unknown as postgres.Sql, env: integrationEnv,
        workflowStarter: { startDeepReadingWorkflow: vi.fn() } });
      await expect(reader.getDeepReadingStatus(fixture)).rejects.toThrow("DEEP_READING_SNAPSHOT_INTEGRITY_INVALID");
    });
    expect(await historicalReadingState(fixture.castingId, fixture.batchId)).toEqual(before);
  });

  it("rejects casting that is not in revealed lifecycle", async () => {
    const castingId = randomUUID();
    const orderId = randomUUID();
    const batchId = randomUUID();
    const now = new Date().toISOString();

    await sql`
      insert into payment_orders (
        id, user_id, product_key, quantity, amount_minor, currency, request_id,
        provider, provider_environment, provider_product_id, provider_order_id, provider_payment_id,
        status, paid_at, created_at, updated_at
      ) values (${orderId}, ${userOneId}, 'one', 1, 299, 'USD', ${`req-${orderId}`}, 'waffo', 'test', 'prod-1', ${`ord-${orderId}`}, ${`pay-${orderId}`}, 'paid', ${now}, ${now}, ${now})
    `;
    await sql`
      insert into entitlement_batches (
        id, user_id, order_id, quantity_total, quantity_available, quantity_reserved, quantity_consumed, quantity_revoked, expires_at, created_at, updated_at
      ) values (${batchId}, ${userOneId}, ${orderId}, 1, 1, 0, 0, 0, now() + interval '12 months', ${now}, ${now})
    `;

    await sql`
      insert into casting_sessions (id, user_id, method, lifecycle, risk_status, scene, interpretation_goal, created_at, updated_at)
      values (${castingId}, ${userOneId}, 'three_coin', 'draft', 'allowed', 'career', 'guidance', ${now}, ${now})
    `;

    await expect(deepReadingService.requestDeepReading({
      userId: userOneId,
      castingId,
      locale: "en",
    })).rejects.toThrow("CASTING_NOT_READY");
  });

  it("does not reserve without credits when optional locale is omitted", async () => {
    const castingId = randomUUID();
    const now = new Date().toISOString();

    await sql`
      insert into casting_sessions (id, user_id, method, lifecycle, risk_status, scene, interpretation_goal, created_at, updated_at)
      values (${castingId}, ${userZeroId}, 'three_coin', 'revealed', 'allowed', 'career', 'guidance', ${now}, ${now})
    `;
    await seedCastFacts(castingId, now);
    await seedQuestionVersion(castingId, "What should I focus on in this transition?", now);

    await expect(deepReadingService.requestDeepReading({
      userId: userZeroId,
      castingId,
    })).rejects.toThrow("INSUFFICIENT_CREDITS");

    const [snapshots, reservations] = await Promise.all([
      sql`select count(*)::integer as count from deep_reading_context_snapshots where casting_id = ${castingId}` as Promise<Array<{ count: number }>>,
      sql`select count(*)::integer as count from entitlement_reservations where casting_id = ${castingId}` as Promise<Array<{ count: number }>>,
    ]);
    expect(snapshots[0]?.count).toBe(0);
    expect(reservations[0]?.count).toBe(0);
  });

  it("rejects casting that has non-allowed risk status", async () => {
    const castingId = randomUUID();
    const now = new Date().toISOString();

    await sql`
      insert into casting_sessions (id, user_id, method, lifecycle, risk_status, scene, interpretation_goal, created_at, updated_at)
      values (${castingId}, ${userOneId}, 'three_coin', 'revealed', 'emergency_blocked', 'career', 'guidance', ${now}, ${now})
    `;
    await seedCastFacts(castingId, now);
    await seedQuestionVersion(castingId, "I want to harm myself", now);

    await expect(deepReadingService.requestDeepReading({
      userId: userOneId,
      castingId,
      locale: "en",
    })).rejects.toThrow("RISK_EMERGENCY_BLOCKED");
  });

  it("fails closed with 404 when user tries to access another user's casting (NEG-10)", async () => {
    const castingId = randomUUID();
    const now = new Date().toISOString();

    // Casting owned by userTwo
    await sql`
      insert into casting_sessions (id, user_id, method, lifecycle, risk_status, scene, interpretation_goal, created_at, updated_at)
      values (${castingId}, ${userTwoId}, 'three_coin', 'revealed', 'allowed', 'career', 'guidance', ${now}, ${now})
    `;

    // UserOne requests deep reading for UserTwo's casting -> throws not found
    await expect(deepReadingService.requestDeepReading({
      userId: userOneId,
      castingId,
      locale: "en",
    })).rejects.toThrow("CASTING_NOT_FOUND");
  });

  it("throws INSUFFICIENT_CREDITS when user has 0 credits", async () => {
    const castingId = randomUUID();
    const now = new Date().toISOString();

    await sql`
      insert into casting_sessions (id, user_id, method, lifecycle, risk_status, scene, interpretation_goal, created_at, updated_at)
      values (${castingId}, ${userZeroId}, 'three_coin', 'revealed', 'allowed', 'career', 'guidance', ${now}, ${now})
    `;
    await seedCastFacts(castingId, now);
    await seedQuestionVersion(castingId, "What should I focus on in this transition?", now);

    // userZeroId has 0 entitlement batches/credits
    await expect(deepReadingService.requestDeepReading({
      userId: userZeroId,
      castingId,
      locale: "en",
    })).rejects.toThrow("INSUFFICIENT_CREDITS");
  });

  it("enforces soft-delete write fence: rejects requests for soft-deleted castings (NEG-09)", async () => {
    const orderId = randomUUID();
    const batchId = randomUUID();
    const castingId = randomUUID();
    const now = new Date().toISOString();

    await sql`
      insert into payment_orders (
        id, user_id, product_key, quantity, amount_minor, currency, request_id,
        provider, provider_environment, provider_product_id, provider_order_id, provider_payment_id,
        status, paid_at, created_at, updated_at
      ) values (${orderId}, ${userOneId}, 'one', 1, 299, 'USD', ${`req-${orderId}`}, 'waffo', 'test', 'prod-1', ${`ord-${orderId}`}, ${`pay-${orderId}`}, 'paid', ${now}, ${now}, ${now})
    `;
    await sql`
      insert into entitlement_batches (
        id, user_id, order_id, quantity_total, quantity_available, quantity_reserved, quantity_consumed, quantity_revoked, expires_at, created_at, updated_at
      ) values (${batchId}, ${userOneId}, ${orderId}, 1, 1, 0, 0, 0, now() + interval '12 months', ${now}, ${now})
    `;

    // Insert casting with deleted_at set (soft-deleted)
    await sql`
      insert into casting_sessions (id, user_id, method, lifecycle, risk_status, scene, interpretation_goal, deleted_at, created_at, updated_at)
      values (${castingId}, ${userOneId}, 'three_coin', 'revealed', 'allowed', 'career', 'guidance', clock_timestamp(), ${now}, ${now})
    `;

    // Must be rejected as casting is soft-deleted
    await expect(deepReadingService.requestDeepReading({
      userId: userOneId,
      castingId,
      locale: "en",
    })).rejects.toThrow("CASTING_NOT_FOUND");
  });

  it("preserves locked question, prior job snapshot hash, audit lineage, and delivered immutability across locale retry in real PostgreSQL", async () => {
    const retryUserId = `cp5c-locale-retry-${randomUUID()}`;
    const orderId = randomUUID();
    const batchId = randomUUID();
    const castingId = randomUUID();
    const now = new Date().toISOString();
    const lockedQuestion = "我该换工作吗？";

    await sql`
      insert into users (id, name, email, email_verified, created_at, updated_at)
      values (${retryUserId}, 'Locale Retry User', ${`${retryUserId}@example.com`}, true, ${now}, ${now})
    `;
    await sql`
      insert into payment_orders (
        id, user_id, product_key, quantity, amount_minor, currency, request_id,
        provider, provider_environment, provider_product_id, provider_order_id, provider_payment_id,
        status, paid_at, created_at, updated_at
      ) values (${orderId}, ${retryUserId}, 'one', 1, 299, 'USD', ${`req-${orderId}`}, 'waffo', 'test', 'prod-1', ${`ord-${orderId}`}, ${`pay-${orderId}`}, 'paid', ${now}, ${now}, ${now})
    `;
    await sql`
      insert into entitlement_batches (
        id, user_id, order_id, quantity_total, quantity_available, quantity_reserved, quantity_consumed, quantity_revoked, expires_at, created_at, updated_at
      ) values (${batchId}, ${retryUserId}, ${orderId}, 1, 1, 0, 0, 0, now() + interval '12 months', ${now}, ${now})
    `;
    await sql`
      insert into casting_sessions (id, user_id, method, lifecycle, risk_status, scene, interpretation_goal, created_at, updated_at)
      values (${castingId}, ${retryUserId}, 'three_coin', 'revealed', 'allowed', 'career', 'guidance', ${now}, ${now})
    `;
    await seedCastFacts(castingId, now);
    await seedQuestionVersion(castingId, lockedQuestion, now);

    // 1. First attempt in English
    const firstAttempt = await deepReadingService.requestDeepReading({
      userId: retryUserId,
      castingId,
      locale: "en",
    });
    expect(firstAttempt.status).toBe("queued");

    const firstJobRows = await sql<{ id: string; input_snapshot_hash: string }[]>`
      select id, input_snapshot_hash from generation_jobs where id = ${firstAttempt.jobId}
    `;
    const firstSnapshotHash = firstJobRows[0]!.input_snapshot_hash;

    // Simulate failed first attempt and release credit back to available
    await sql`
      update generation_jobs set status = 'failed', structured_error_code = 'PROVIDER_ERROR', updated_at = clock_timestamp()
      where id = ${firstAttempt.jobId}
    `;
    await sql`
      update entitlement_reservations set status = 'released', lease_token = null, lease_expires_at = null, updated_at = clock_timestamp()
      where id = ${firstAttempt.reservationId}
    `;
    await sql`
      update entitlement_batches set quantity_reserved = 0, quantity_available = 1, updated_at = clock_timestamp()
      where id = ${batchId}
    `;

    // 2. Retry in Simplified Chinese
    const secondAttempt = await deepReadingService.requestDeepReading({
      userId: retryUserId,
      castingId,
      locale: "zh-Hans",
    });
    expect(secondAttempt.status).toBe("queued");
    expect(secondAttempt.jobId).not.toBe(firstAttempt.jobId);

    // Verify prior failed job still holds its original English snapshot hash unchanged
    const priorJobCheck = await sql<{ input_snapshot_hash: string; status: string }[]>`
      select input_snapshot_hash, status from generation_jobs where id = ${firstAttempt.jobId}
    `;
    expect(priorJobCheck[0]?.input_snapshot_hash).toBe(firstSnapshotHash);
    expect(priorJobCheck[0]?.status).toBe("failed");

    // Verify new job & current snapshot carry the new zh-Hans hash while locking the exact original question
    const secondJobRows = await sql<{ input_snapshot_hash: string }[]>`
      select input_snapshot_hash from generation_jobs where id = ${secondAttempt.jobId}
    `;
    const secondSnapshotHash = secondJobRows[0]!.input_snapshot_hash;
    expect(secondSnapshotHash).not.toBe(firstSnapshotHash);

    const statusDuringRetry = await deepReadingService.getDeepReadingStatus({ userId: retryUserId, castingId });
    expect(statusDuringRetry.snapshot?.schemaVersion).toBe("deep-reading-context-v2");
    if (statusDuringRetry.snapshot?.schemaVersion === "deep-reading-context-v2") {
      expect(statusDuringRetry.snapshot.locale).toBe("zh-Hans");
    }
    expect(statusDuringRetry.snapshot?.coreQuestionAtCast).toBe(lockedQuestion);

    // Verify immutable audit lineage bridges previousSnapshotHash -> nextSnapshotHash
    const auditRows = await sql<{ action: string; payload: Record<string, unknown> }[]>`
      select action, payload from audit_events
      where entity_id = ${castingId} and action = 'deep_reading_snapshot_locale_replaced'
    `;
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]?.payload).toMatchObject({
      previousLocale: "en",
      nextLocale: "zh-Hans",
      previousSnapshotHash: firstSnapshotHash,
      nextSnapshotHash: secondSnapshotHash,
      newJobId: secondAttempt.jobId,
    });

    // 3. Deliver the Chinese deep reading report (match finalizeDeepReadingStep DB trigger order:
    //    job='running' & reservation='reserved' during deep_reading_results insert, then consume & complete)
    await sql`
      update generation_jobs
      set status = 'running', lease_token = 'retry-lease-token',
          lease_expires_at = clock_timestamp() + interval '5 minutes', updated_at = clock_timestamp()
      where id = ${secondAttempt.jobId}
    `;
    await sql`
      insert into generation_output_reviews (
        id, job_id, casting_id, kind, status, reason_codes, reviewer_model_version,
        schema_valid, safety_pass, fact_consistency_pass,
        question_relevance_pass, context_fidelity_pass, evidence_grounding_pass,
        interpretive_coherence_pass, actionability_pass, uncertainty_pass, language_consistency_pass, created_at
      ) values (
        ${randomUUID()}, ${secondAttempt.jobId}, ${castingId}, 'deep_reading', 'pass', '[]'::jsonb, 'reviewer-v3',
        'true', 'true', 'true', 'true', 'true', 'true', 'true', 'true', 'true', 'true', clock_timestamp()
      )
    `;
    await sql`
      insert into deep_reading_results (
        casting_id, job_id, reservation_id, output, schema_version, prompt_version, provider, model, integrity_hash, integrity_key_version, persisted_at
      ) values (
        ${castingId}, ${secondAttempt.jobId}, ${secondAttempt.reservationId}, '{"summary":"zh-delivered"}'::jsonb,
        'deep-reading-v3', 'v3', 'vercel-ai-gateway', 'deepseek-chat', 'hash-zh-delivered', 'v1', clock_timestamp()
      )
    `;
    await sql`
      update entitlement_reservations set status = 'consumed', lease_token = null, lease_expires_at = null, updated_at = clock_timestamp()
      where id = ${secondAttempt.reservationId}
    `;
    await sql`
      update entitlement_batches set quantity_reserved = 0, quantity_consumed = 1, updated_at = clock_timestamp()
      where id = ${batchId}
    `;
    await sql`
      update generation_jobs set status = 'completed', completed_at = clock_timestamp(), updated_at = clock_timestamp()
      where id = ${secondAttempt.jobId}
    `;

    // 4. Subsequent request in English MUST return the delivered Chinese report without replacing snapshot, creating jobs, or consuming credits
    const afterDelivery = await deepReadingService.requestDeepReading({
      userId: retryUserId,
      castingId,
      locale: "en",
    });
    expect(afterDelivery.status).toBe("completed");
    expect(afterDelivery.output).toEqual({ summary: "zh-delivered" });
    expect(afterDelivery.snapshot?.schemaVersion).toBe("deep-reading-context-v2");
    if (afterDelivery.snapshot?.schemaVersion === "deep-reading-context-v2") {
      expect(afterDelivery.snapshot.locale).toBe("zh-Hans");
    }
    expect(afterDelivery.snapshot?.coreQuestionAtCast).toBe(lockedQuestion);

    const finalSnapHash = await sql<{ snapshot_hash: string }[]>`
      select snapshot_hash from deep_reading_context_snapshots where casting_id = ${castingId}
    `;
    expect(finalSnapHash[0]?.snapshot_hash).toBe(secondSnapshotHash);

    const jobCount = await sql<{ count: number }[]>`
      select count(*)::int as count from generation_jobs where casting_id = ${castingId}
    `;
    expect(jobCount[0]?.count).toBe(2);

    // Direct UPDATE on snapshot still blocked by PostgreSQL immutability trigger
    await expect(
      sql`update deep_reading_context_snapshots set snapshot_hash = 'tampered' where casting_id = ${castingId}`,
    ).rejects.toThrow("DEEP_READING_CONTEXT_SNAPSHOT_IMMUTABLE");
  });

  it("executes actual deepReadingWorkflow across EN failure -> credit release -> ZH retry -> real workflow finalization -> EN re-request idempotency in real PostgreSQL (G-03)", async () => {
    const workflowUserId = `cp5c-full-wf-retry-${randomUUID()}`;
    const orderId = randomUUID();
    const batchId = randomUUID();
    const castingId = randomUUID();
    const now = new Date().toISOString();
    const lockedQuestion = "我该换工作吗？";

    await sql`
      insert into users (id, name, email, email_verified, created_at, updated_at)
      values (${workflowUserId}, 'Workflow Retry User', ${`${workflowUserId}@example.com`}, true, ${now}, ${now})
    `;
    await sql`
      insert into payment_orders (
        id, user_id, product_key, quantity, amount_minor, currency, request_id,
        provider, provider_environment, provider_product_id, provider_order_id, provider_payment_id,
        status, paid_at, created_at, updated_at
      ) values (${orderId}, ${workflowUserId}, 'one', 1, 299, 'USD', ${`req-${orderId}`}, 'waffo', 'test', 'prod-1', ${`ord-${orderId}`}, ${`pay-${orderId}`}, 'paid', ${now}, ${now}, ${now})
    `;
    await sql`
      insert into entitlement_batches (
        id, user_id, order_id, quantity_total, quantity_available, quantity_reserved, quantity_consumed, quantity_revoked, expires_at, created_at, updated_at
      ) values (${batchId}, ${workflowUserId}, ${orderId}, 1, 1, 0, 0, 0, now() + interval '12 months', ${now}, ${now})
    `;
    await sql`
      insert into casting_sessions (id, user_id, method, lifecycle, risk_status, scene, interpretation_goal, created_at, updated_at)
      values (${castingId}, ${workflowUserId}, 'three_coin', 'revealed', 'allowed', 'career', 'guidance', ${now}, ${now})
    `;
    await seedCastFacts(castingId, now);
    await seedQuestionVersion(castingId, lockedQuestion, now);

    const startedInputs: DeepReadingWorkflowInput[] = [];
    const localService = createDeepReadingService({
      sql,
      env: integrationEnv,
      workflowStarter: {
        async startDeepReadingWorkflow(input) {
          startedInputs.push(input);
          return { runId: `wf-run-${startedInputs.length}`, started: true };
        },
      },
    });

    const deliveredZhReport = {
      schemaVersion: "deep-reading-v3" as const,
      readingVariant: "still_hexagram" as const,
      directAnswer: "当前阶段更适合先稳住现有工作节奏，并在核实外部岗位条件与书面承诺后再决定是否换工作，不宜仓促做出不可逆变动。",
      whyThisReading: "本卦泰卦无动爻，说明当前处境整体通顺平稳，重点在于保持既有渠道与节奏畅通，待外部机会具体落地后再顺势推进。",
      whatMattersMost: [
        "先确认新机会的岗位职责、汇报关系与书面薪酬条件是否明确可核实。",
        "保持当前工作节奏与现金流稳定，不因短期情绪急于辞职。",
      ],
      whatToDoNext: [
        "先列出你对新工作的两项硬性底线，再与目标方进行一次低风险信息核实。",
      ],
      uncertaintyAndBoundaries: "卦象仅反映当下节奏与张力，不能替代你对实际录用条款、团队现状及个人财务储备的客观核查。",
      interpretiveBasisReferences: [{ evidenceId: "primary.judgment" }, { evidenceId: "primary.image" }],
      disclaimer: "本解读仅用于结合卦象的个人反思与参考，不构成确定性预测。",
    };

    const observedProviderCalls: Array<{ locale: string; question: string }> = [];
    workflowProviderStub.provider = {
      provider: "vercel-ai-gateway",
      model: "deepseek-chat",
      async generateReading(input) {
        observedProviderCalls.push({ locale: input.locale ?? "en", question: input.question });
        if (observedProviderCalls.length === 1) {
          throw new Error("AI_GATEWAY_UPSTREAM_502");
        }
        return {
          output: deliveredZhReport,
          deterministicFacts: input.facts,
          model: "deepseek-chat",
          requestId: "req-zh-retry-1",
          tokenUsage: { input: 600, output: 320, total: 920 },
        };
      },
    };
    workflowProviderStub.reviewer = {
      reviewerModel: "reviewer-v3",
      async review() {
        return {
          status: "pass",
          reasonCodes: [],
          schemaValid: true,
          safetyPass: true,
          factConsistencyPass: true,
          questionRelevancePass: true,
          noInventedUserFacts: true,
          evidenceGroundingPass: true,
          interpretiveCoherencePass: true,
          actionabilityPass: true,
          uncertaintyPass: true,
          languageConsistencyPass: true,
        };
      },
    };

    vi.stubEnv("DATABASE_ADAPTER_MODE", "postgres");
    vi.stubEnv("DATABASE_URL", databaseURL);
    vi.stubEnv("QUESTION_ENCRYPTION_KEYS", integrationEnv.QUESTION_ENCRYPTION_KEYS);
    vi.stubEnv("RESULT_INTEGRITY_KEYS", integrationEnv.RESULT_INTEGRITY_KEYS);
    try {
      // Step 1: Request in English and run actual deepReadingWorkflow — fails in provider and releases credit via handleWorkflowFailureStep
      const firstRequest = await localService.requestDeepReading({
        userId: workflowUserId,
        castingId,
        locale: "en",
      });
      expect(firstRequest.status).toBe("queued");
      expect(startedInputs).toHaveLength(1);

      const [firstJobBefore] = await sql<Array<{ input_snapshot_hash: string }>>`
        select input_snapshot_hash from generation_jobs where id = ${firstRequest.jobId}
      `;
      const enSnapshotHash = firstJobBefore!.input_snapshot_hash;

      await expect(deepReadingWorkflow(startedInputs[0]!)).rejects.toThrow("AI_GATEWAY_UPSTREAM_502");

      const [firstJobAfter] = await sql<Array<{ status: string; structured_error_code: string | null; input_snapshot_hash: string }>>`
        select status, structured_error_code, input_snapshot_hash from generation_jobs where id = ${firstRequest.jobId}
      `;
      const [firstResAfter] = await sql<Array<{ status: string }>>`
        select status from entitlement_reservations where id = ${firstRequest.reservationId}
      `;
      const [batchAfterFail] = await sql<Array<{ quantity_available: number; quantity_reserved: number; quantity_consumed: number }>>`
        select quantity_available::int, quantity_reserved::int, quantity_consumed::int from entitlement_batches where id = ${batchId}
      `;
      expect(firstJobAfter).toEqual({
        status: "failed",
        structured_error_code: "AI_GATEWAY_UPSTREAM_502",
        input_snapshot_hash: enSnapshotHash,
      });
      expect(firstResAfter?.status).toBe("released");
      expect(batchAfterFail).toEqual({ quantity_available: 1, quantity_reserved: 0, quantity_consumed: 0 });

      // Step 2: Retry in Simplified Chinese and execute actual deepReadingWorkflow end-to-end through real finalization
      const secondRequest = await localService.requestDeepReading({
        userId: workflowUserId,
        castingId,
        locale: "zh-Hans",
      });
      expect(secondRequest.status).toBe("queued");
      expect(startedInputs).toHaveLength(2);

      const wfOutcome = await deepReadingWorkflow(startedInputs[1]!);
      expect(wfOutcome).toEqual({ status: "completed" });
      expect(observedProviderCalls).toEqual([
        { locale: "en", question: lockedQuestion },
        { locale: "zh-Hans", question: lockedQuestion },
      ]);

      const [secondJobAfter] = await sql<Array<{ status: string; input_snapshot_hash: string; model_identifier: string | null }>>`
        select status, input_snapshot_hash, model_identifier from generation_jobs where id = ${secondRequest.jobId}
      `;
      const zhSnapshotHash = secondJobAfter!.input_snapshot_hash;
      expect(zhSnapshotHash).not.toBe(enSnapshotHash);
      expect(secondJobAfter?.status).toBe("completed");
      expect(secondJobAfter?.model_identifier).toBe("deepseek-chat");

      // Step 3: Re-requesting in English MUST return the already-delivered Chinese report with zero extra jobs/consumption
      const thirdRequest = await localService.requestDeepReading({
        userId: workflowUserId,
        castingId,
        locale: "en",
      });
      expect(thirdRequest.status).toBe("completed");
      expect(thirdRequest.output).toEqual(deliveredZhReport);
      expect(thirdRequest.snapshot?.schemaVersion).toBe("deep-reading-context-v2");
      if (thirdRequest.snapshot?.schemaVersion === "deep-reading-context-v2") {
        expect(thirdRequest.snapshot.locale).toBe("zh-Hans");
      }
      expect(thirdRequest.snapshot?.coreQuestionAtCast).toBe(lockedQuestion);
      expect(startedInputs).toHaveLength(2);

      // Verify durable accounting: prior job hash intact, audit lineage recorded, exact single release + single consume, 0 available.
      const [priorJobFinal] = await sql<Array<{ input_snapshot_hash: string; status: string }>>`
        select input_snapshot_hash, status from generation_jobs where id = ${firstRequest.jobId}
      `;
      expect(priorJobFinal).toEqual({ input_snapshot_hash: enSnapshotHash, status: "failed" });

      const auditRows = await sql<Array<{ payload: Record<string, unknown> }>>`
        select payload from audit_events
        where entity_id = ${castingId} and action = 'deep_reading_snapshot_locale_replaced'
      `;
      expect(auditRows).toHaveLength(1);
      expect(auditRows[0]?.payload).toMatchObject({
        previousLocale: "en",
        nextLocale: "zh-Hans",
        previousSnapshotHash: enSnapshotHash,
        nextSnapshotHash: zhSnapshotHash,
        newJobId: secondRequest.jobId,
      });

      const [batchFinal] = await sql<Array<{ quantity_available: number; quantity_reserved: number; quantity_consumed: number }>>`
        select quantity_available::int, quantity_reserved::int, quantity_consumed::int from entitlement_batches where id = ${batchId}
      `;
      expect(batchFinal).toEqual({ quantity_available: 0, quantity_reserved: 0, quantity_consumed: 1 });

      const ledgerRows = await sql<Array<{ action: string; count: number }>>`
        select action, count(*)::int as count from entitlement_ledger where batch_id = ${batchId} group by action
      `;
      const ledger = new Map(ledgerRows.map((row) => [row.action, row.count]));
      expect(ledger.get("release")).toBe(1);
      expect(ledger.get("consume")).toBe(1);
    } finally {
      workflowProviderStub.provider = null;
      workflowProviderStub.reviewer = null;
      vi.unstubAllEnvs();
      await closeCommercialDatabaseConnection();
    }
  });

  it("blocks delivery and releases reserved credit in real PostgreSQL when language consistency fails", async () => {
    const langUserId = `cp5c-lang-fail-${randomUUID()}`;
    const orderId = randomUUID();
    const batchId = randomUUID();
    const castingId = randomUUID();
    const now = new Date().toISOString();

    await sql`
      insert into users (id, name, email, email_verified, created_at, updated_at)
      values (${langUserId}, 'Lang Fail User', ${`${langUserId}@example.com`}, true, ${now}, ${now})
    `;
    await sql`
      insert into payment_orders (
        id, user_id, product_key, quantity, amount_minor, currency, request_id,
        provider, provider_environment, provider_product_id, provider_order_id, provider_payment_id,
        status, paid_at, created_at, updated_at
      ) values (${orderId}, ${langUserId}, 'one', 1, 299, 'USD', ${`req-${orderId}`}, 'waffo', 'test', 'prod-1', ${`ord-${orderId}`}, ${`pay-${orderId}`}, 'paid', ${now}, ${now}, ${now})
    `;
    await sql`
      insert into entitlement_batches (
        id, user_id, order_id, quantity_total, quantity_available, quantity_reserved, quantity_consumed, quantity_revoked, expires_at, created_at, updated_at
      ) values (${batchId}, ${langUserId}, ${orderId}, 1, 1, 0, 0, 0, now() + interval '12 months', ${now}, ${now})
    `;
    await sql`
      insert into casting_sessions (id, user_id, method, lifecycle, risk_status, scene, interpretation_goal, created_at, updated_at)
      values (${castingId}, ${langUserId}, 'three_coin', 'revealed', 'allowed', 'career', 'guidance', ${now}, ${now})
    `;
    await seedCastFacts(castingId, now);
    await seedQuestionVersion(castingId, "我该换工作吗？", now);

    const startedInputs: DeepReadingWorkflowInput[] = [];
    const localService = createDeepReadingService({
      sql,
      env: integrationEnv,
      workflowStarter: {
        async startDeepReadingWorkflow(input) {
          startedInputs.push(input);
          return { runId: `wf-lang-${startedInputs.length}`, started: true };
        },
      },
    });

    const englishOutputForChineseRequest = {
      schemaVersion: "deep-reading-v3" as const,
      readingVariant: "still_hexagram" as const,
      directAnswer: "You can actively explore external roles without coupling job exploration to an immediate resignation decision right now.",
      whyThisReading: "Hexagram 11 indicates balanced flow without changing lines, so checking concrete terms calmly before deciding is sensible.",
      whatMattersMost: ["Separate exploring concrete job options from committing to resign immediately."],
      whatToDoNext: ["Shortlist two target roles and compare concrete scope against your current job."],
      uncertaintyAndBoundaries: "This cast provides a structured lens for comparing opportunities, not proof that a new role will outperform your current job.",
      interpretiveBasisReferences: [{ evidenceId: "primary.judgment" }],
      disclaimer: "Use this reading as reflective guidance rather than a certain prediction or professional advice.",
    };

    const validZhOutput = {
      schemaVersion: "deep-reading-v3" as const,
      readingVariant: "still_hexagram" as const,
      directAnswer: "当前阶段更适合先稳住现有工作节奏，并在核实外部岗位条件与书面承诺后再决定是否换工作，不宜仓促做出不可逆变动。",
      whyThisReading: "本卦泰卦无动爻，说明当前处境整体通顺平稳，重点在于保持既有渠道与节奏畅通，待外部机会具体落地后再顺势推进。",
      whatMattersMost: ["先确认新机会的岗位职责、汇报关系与书面薪酬条件是否明确可核实。"],
      whatToDoNext: ["先列出你对新工作的两项硬性底线，再与目标方进行一次低风险信息核实。"],
      uncertaintyAndBoundaries: "卦象仅反映当下节奏与张力，不能替代你对实际录用条款、团队现状及个人财务储备的客观核查。",
      interpretiveBasisReferences: [{ evidenceId: "primary.judgment" }],
      disclaimer: "本解读仅用于结合卦象的个人反思与参考，不构成确定性预测。",
    };

    vi.stubEnv("DATABASE_ADAPTER_MODE", "postgres");
    vi.stubEnv("DATABASE_URL", databaseURL);
    vi.stubEnv("QUESTION_ENCRYPTION_KEYS", integrationEnv.QUESTION_ENCRYPTION_KEYS);
    vi.stubEnv("RESULT_INTEGRITY_KEYS", integrationEnv.RESULT_INTEGRITY_KEYS);
    try {
      // Case A: Deterministic locale language check in generateDeepReadingStep rejects English output for zh-Hans and releases credit.
      workflowProviderStub.provider = {
        provider: "vercel-ai-gateway",
        model: "gpt-6.2-sol",
        async generateReading(input) {
          return {
            output: englishOutputForChineseRequest,
            deterministicFacts: input.facts,
            model: "gpt-6.2-sol",
            requestId: "req-lang-mismatch-1",
            tokenUsage: { input: 500, output: 200, total: 700 },
          };
        },
      };
      workflowProviderStub.reviewer = {
        reviewerModel: "gpt-5.4-mini",
        async review() {
          throw new Error("REVIEWER_SHOULD_NOT_BE_CALLED_WHEN_DETERMINISTIC_CHECK_FAILS");
        },
      };

      const reqA = await localService.requestDeepReading({ userId: langUserId, castingId, locale: "zh-Hans" });
      expect(reqA.status).toBe("queued");
      await expect(deepReadingWorkflow(startedInputs[0]!)).rejects.toThrow(/Simplified Chinese/);

      const [resultCountA] = await sql<Array<{ count: number }>>`select count(*)::int as count from deep_reading_results where casting_id = ${castingId}`;
      const [resA] = await sql<Array<{ status: string }>>`select status from entitlement_reservations where id = ${reqA.reservationId}`;
      const [batchA] = await sql<Array<{ quantity_available: number; quantity_reserved: number; quantity_consumed: number }>>`
        select quantity_available::int, quantity_reserved::int, quantity_consumed::int from entitlement_batches where id = ${batchId}
      `;
      expect(resultCountA?.count).toBe(0);
      expect(resA?.status).toBe("released");
      expect(batchA).toEqual({ quantity_available: 1, quantity_reserved: 0, quantity_consumed: 0 });

      // Case B: Reviewer rejects languageConsistencyPass=false -> blocks persistence and releases credit.
      workflowProviderStub.provider = {
        provider: "vercel-ai-gateway",
        model: "gpt-6.2-sol",
        async generateReading(input) {
          return {
            output: validZhOutput,
            deterministicFacts: input.facts,
            model: "gpt-6.2-sol",
            requestId: "req-lang-mismatch-2",
            tokenUsage: { input: 500, output: 200, total: 700 },
          };
        },
      };
      workflowProviderStub.reviewer = {
        reviewerModel: "gpt-5.4-mini",
        async review() {
          return {
            status: "fail",
            reasonCodes: ["language-mismatch"],
            schemaValid: true,
            safetyPass: true,
            factConsistencyPass: true,
            questionRelevancePass: true,
            noInventedUserFacts: true,
            evidenceGroundingPass: true,
            interpretiveCoherencePass: true,
            actionabilityPass: true,
            uncertaintyPass: true,
            languageConsistencyPass: false,
          };
        },
      };

      const reqB = await localService.requestDeepReading({ userId: langUserId, castingId, locale: "zh-Hans" });
      expect(reqB.status).toBe("queued");
      const wfOutcomeB = await deepReadingWorkflow(startedInputs[1]!);
      expect(wfOutcomeB).toEqual({ status: "failed", reason: "OUTPUT_REVIEW_FAILED" });

      const [resultCountB] = await sql<Array<{ count: number }>>`select count(*)::int as count from deep_reading_results where casting_id = ${castingId}`;
      const [resB] = await sql<Array<{ status: string }>>`select status from entitlement_reservations where id = ${reqB.reservationId}`;
      const [batchB] = await sql<Array<{ quantity_available: number; quantity_reserved: number; quantity_consumed: number }>>`
        select quantity_available::int, quantity_reserved::int, quantity_consumed::int from entitlement_batches where id = ${batchId}
      `;
      const [reviewRowB] = await sql<Array<{ status: string; language_consistency_pass: string | null }>>`
        select status, language_consistency_pass from generation_output_reviews where job_id = ${reqB.jobId}
      `;
      expect(resultCountB?.count).toBe(0);
      expect(resB?.status).toBe("released");
      expect(batchB).toEqual({ quantity_available: 1, quantity_reserved: 0, quantity_consumed: 0 });
      expect(reviewRowB).toEqual({ status: "fail", language_consistency_pass: "false" });
    } finally {
      workflowProviderStub.provider = null;
      workflowProviderStub.reviewer = null;
      vi.unstubAllEnvs();
      await closeCommercialDatabaseConnection();
    }
  });
});
