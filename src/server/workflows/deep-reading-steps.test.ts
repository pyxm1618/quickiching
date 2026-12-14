import { beforeEach, describe, expect, it, vi } from "vitest";
import { FatalError } from "workflow";
import { encryptDeepReadingContextSnapshot } from "@/server/generation/deep-reading-snapshot";
import {
  calculateDeepReadingContextSnapshotHash,
  resultIntegrityHmac,
} from "@/server/generation/integrity";
import type { DeepReadingContextSnapshot } from "@/domain/generation/deep-reading-contract";
import type { OutputReviewDecision, ProviderGenerationResult } from "@/server/generation/types";

const mocks = vi.hoisted(() => ({
  sql: vi.fn(),
  providerGenerate: vi.fn(),
  providerFactoryError: null as Error | null,
  reviewerReview: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({
  getPostgresClient: () => mocks.sql,
}));

vi.mock("@/server/generation/ai-sdk-provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/generation/ai-sdk-provider")>();
  return {
    ...actual,
    createAiSdkDeepReadingProvider: async () => {
      if (mocks.providerFactoryError) throw mocks.providerFactoryError;
      return {
        provider: "vercel-ai-gateway",
        model: "deepseek/deepseek-v3",
        generateReading: mocks.providerGenerate,
      };
    },
    createAiSdkOutputReviewer: async () => ({
      reviewerModel: "deepseek/deepseek-v3",
      review: mocks.reviewerReview,
    }),
  };
});

import {
  claimJobLeaseStep,
  finalizeDeepReadingStep,
  generateDeepReadingStep,
  reviewDeepReadingStep,
} from "./deep-reading-steps";

const TEST_ENV = {
  QUESTION_ENCRYPTION_KEYS: "v1:workflow-steps-test-enc-key",
  RESULT_INTEGRITY_KEYS: "v1:workflow-steps-test-int-key",
  AI_MODEL_DEEP_READING: "deepseek/deepseek-v3",
};

const castingId = "20000000-0000-4000-8000-000000000001";
const jobId = "30000000-0000-4000-8000-000000000001";
const reservationId = "40000000-0000-4000-8000-000000000001";
const idempotencyKey = `deep:${castingId}:0:${jobId}`;

const baseSnapshot: DeepReadingContextSnapshot = {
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
  locale: "zh-Hans",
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

const validReport = {
  schemaVersion: "deep-reading-v3" as const,
  readingVariant: "still_hexagram" as const,
  directAnswer: "当前阶段整体节奏相对平稳，更适合先巩固现有优势，再结合清晰可核实的外部机会评估是否转换岗位。",
  whyThisReading: "泰卦无动爻提示目前局势以稳态与顺畅协作为主，贸然打破现有节奏未必带来更优回报，宜先稳中求进。",
  whatMattersMost: ["评估当前岗位是否仍有成长空间与可争取资源。"],
  whatToDoNext: ["先梳理下季度目标并与上级确认一次明确的职责与回报预期。"],
  uncertaintyAndBoundaries: "卦象反映当前稳态格局，无法替代你对实际录用条件与个人财务安排的判断，应以事实为准。",
  interpretiveBasisReferences: [{ evidenceId: "primary.judgment" }],
  disclaimer: "本解读仅用于结合卦象的个人思考与参考，不构成确定性预测。",
};

function makeSeededFixtures(snapshot: DeepReadingContextSnapshot = baseSnapshot) {
  const encrypted = encryptDeepReadingContextSnapshot(castingId, snapshot, TEST_ENV);
  const snapshotHash = calculateDeepReadingContextSnapshotHash(snapshot, TEST_ENV);
  const resultHmac = resultIntegrityHmac(snapshot.facts, {
    version: "v1",
    material: "workflow-steps-test-int-key",
  });
  return { encrypted, snapshotHash, resultHmac };
}

describe("deep-reading workflow steps reliability and audit persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.providerFactoryError = null;
    for (const [k, v] of Object.entries(TEST_ENV)) vi.stubEnv(k, v);
    Object.assign(mocks.sql, {
      begin: async (cb: (tx: unknown) => Promise<unknown>) => cb(mocks.sql),
    });
  });

  it("reuses active lease when claimJobLeaseStep is retried by the same workflow run instead of self-locking", async () => {
    const { encrypted, snapshotHash, resultHmac } = makeSeededFixtures();
    const futureTimeout = new Date(Date.now() + 4 * 60 * 1000).toISOString();
    const futureLease = new Date(Date.now() + 4 * 60 * 1000).toISOString();
    const executedQueries: string[] = [];

    mocks.sql.mockImplementation(async (parts: TemplateStringsArray) => {
      const q = parts.join("?").toLowerCase();
      executedQueries.push(q);
      if (q.includes("from casting_sessions c")) {
        return [{
          id: castingId,
          casting_id: castingId,
          user_id: "user-1",
          deleted_at: null,
          generation_epoch: 0,
          lifecycle: "revealed",
          risk_status: "allowed",
          scene: "career",
          interpretation_goal: "what_do_i_need_to_see_clearly",
          method: "three_coin",
          line_values: baseSnapshot.facts.lineValuesBottomUp,
          primary_hexagram_number: 11,
          moving_line_positions: [],
          relating_hexagram_number: null,
          algorithm_version: "three-coin-v1",
          classic_mapping_version: "king-wen-v1",
          result_hmac: resultHmac,
          result_hmac_key_version: "v1",
        }];
      }
      if (q.includes("select * from generation_jobs")) {
        return [{
          id: jobId,
          casting_id: castingId,
          generation_epoch: 0,
          status: "running",
          lease_owner: "workflow:run-abc",
          lease_token: "existing-lease-token-1",
          lease_expires_at: futureLease,
          timeout_at: futureTimeout,
          input_snapshot_hash: snapshotHash,
        }];
      }
      if (q.includes("from deep_reading_context_snapshots")) {
        return [{
          ciphertext: encrypted.ciphertext,
          iv: encrypted.iv,
          auth_tag: encrypted.authTag,
          encryption_key_version: encrypted.encryptionKeyVersion,
          snapshot_hash: snapshotHash,
        }];
      }
      return [];
    });

    const claimed = await claimJobLeaseStep({
      castingId,
      jobId,
      idempotencyKey,
      generationEpoch: 0,
      workflowRunId: "run-abc",
    });

    expect(claimed.leaseToken).toBe("existing-lease-token-1");
    expect(claimed.inputSnapshotHash).toBe(snapshotHash);
    expect(executedQueries.some((q) => q.includes("set lease_expires_at"))).toBe(true);
  });

  it("throws FatalError for deterministic unrecoverable failures (deadline, integrity, lease, config, evidence)", async () => {
    // 1. GENERATION_LEASE_EXPIRED
    mocks.sql.mockResolvedValueOnce([{ active: false }]);
    await expect(generateDeepReadingStep({
      providerInput: { castingId, question: "我该换工作吗？", facts: baseSnapshot.facts, locale: "zh-Hans", knowledge: baseSnapshot.knowledge },
      jobId,
      leaseToken: "expired",
    })).rejects.toSatisfy((err: unknown) => err instanceof FatalError && err.message === "GENERATION_LEASE_EXPIRED");

    // 2. AI_ADAPTER_CONFIGURATION_UNAVAILABLE
    mocks.sql.mockResolvedValueOnce([{ active: true }]);
    mocks.providerFactoryError = new Error("AI_ADAPTER_CONFIGURATION_UNAVAILABLE");
    await expect(generateDeepReadingStep({
      providerInput: { castingId, question: "我该换工作吗？", facts: baseSnapshot.facts, locale: "zh-Hans", knowledge: baseSnapshot.knowledge },
      jobId,
      leaseToken: "valid",
    })).rejects.toSatisfy((err: unknown) => err instanceof FatalError && err.message === "AI_ADAPTER_CONFIGURATION_UNAVAILABLE");
    mocks.providerFactoryError = null;

    // 3. DEEP_READING_EVIDENCE_INVALID
    mocks.sql.mockResolvedValueOnce([{ active: true }]);
    mocks.providerGenerate.mockResolvedValueOnce({
      output: { ...validReport, interpretiveBasisReferences: [{ evidenceId: "nonexistent.id" }] },
      deterministicFacts: baseSnapshot.facts,
    });
    await expect(generateDeepReadingStep({
      providerInput: { castingId, question: "我该换工作吗？", facts: baseSnapshot.facts, locale: "zh-Hans", knowledge: baseSnapshot.knowledge },
      jobId,
      leaseToken: "valid",
    })).rejects.toSatisfy((err: unknown) => err instanceof FatalError && err.message === "DEEP_READING_EVIDENCE_INVALID");

    // 4. Transient network timeout stays retryable (NOT FatalError)
    mocks.sql.mockResolvedValueOnce([{ active: true }]);
    mocks.providerGenerate.mockRejectedValueOnce(new Error("AI_GATEWAY_TIMEOUT"));
    await expect(generateDeepReadingStep({
      providerInput: { castingId, question: "我该换工作吗？", facts: baseSnapshot.facts, locale: "zh-Hans", knowledge: baseSnapshot.knowledge },
      jobId,
      leaseToken: "valid",
    })).rejects.toSatisfy((err: unknown) => !(err instanceof FatalError) && err instanceof Error && err.message === "AI_GATEWAY_TIMEOUT");

    // 5. CAST_RESULT_INTEGRITY_INVALID in claimJobLeaseStep
    const { encrypted, snapshotHash } = makeSeededFixtures();
    mocks.sql.mockImplementation(async (parts: TemplateStringsArray) => {
      const q = parts.join("?").toLowerCase();
      if (q.includes("from casting_sessions c")) {
        return [{
          id: castingId, casting_id: castingId, user_id: "user-1", deleted_at: null,
          generation_epoch: 0, lifecycle: "revealed", risk_status: "allowed", scene: "career",
          method: "three_coin", line_values: baseSnapshot.facts.lineValuesBottomUp,
          primary_hexagram_number: 11, moving_line_positions: [], relating_hexagram_number: null,
          algorithm_version: "three-coin-v1", classic_mapping_version: "king-wen-v1",
          result_hmac: "tampered-hmac", result_hmac_key_version: "v1",
        }];
      }
      if (q.includes("select * from generation_jobs")) {
        return [{
          id: jobId, casting_id: castingId, generation_epoch: 0, status: "queued",
          timeout_at: new Date(Date.now() + 60_000).toISOString(), input_snapshot_hash: snapshotHash,
        }];
      }
      if (q.includes("from deep_reading_context_snapshots")) {
        return [{
          ciphertext: encrypted.ciphertext, iv: encrypted.iv, auth_tag: encrypted.authTag,
          encryption_key_version: encrypted.encryptionKeyVersion, snapshot_hash: snapshotHash,
        }];
      }
      return [];
    });
    await expect(claimJobLeaseStep({
      castingId, jobId, idempotencyKey, generationEpoch: 0,
    })).rejects.toSatisfy((err: unknown) => err instanceof FatalError && err.message === "CAST_RESULT_INTEGRITY_INVALID");
  });

  it("persists failed review decision (with normalized status='fail' and reasonCodes) to generation_output_reviews", async () => {
    const insertedReviews: Array<{ query: string; values: unknown[] }> = [];
    mocks.sql.mockImplementation(async (parts: TemplateStringsArray, ...values: unknown[]) => {
      const q = parts.join("?").toLowerCase();
      if (q.includes("from generation_jobs")) return [{ active: true }];
      if (q.includes("insert into generation_output_reviews")) {
        insertedReviews.push({ query: q, values });
        return [];
      }
      return [];
    });

    const failedDecision: OutputReviewDecision = {
      status: "pass", // LLM claimed pass but failed a required dimension!
      reasonCodes: ["LANGUAGE_MISMATCH"],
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
    mocks.reviewerReview.mockResolvedValueOnce(failedDecision);

    const decision = await reviewDeepReadingStep({
      output: validReport,
      providerInput: { castingId, question: "我该换工作吗？", facts: baseSnapshot.facts, locale: "zh-Hans", knowledge: baseSnapshot.knowledge },
      jobId,
      leaseToken: "lease-1",
    });

    expect(decision).toEqual(failedDecision);
    expect(insertedReviews).toHaveLength(1);
    expect(insertedReviews[0]?.values).toContain("fail");
    expect(insertedReviews[0]?.values).toContain(JSON.stringify(["LANGUAGE_MISMATCH"]));
    expect(insertedReviews[0]?.values).toContain("false");
  });

  it("persists model_identifier, provider_request_identifier, and token_usage when finalizing generation_jobs", async () => {
    const { encrypted, snapshotHash, resultHmac } = makeSeededFixtures();
    const jobUpdateCalls: Array<{ query: string; values: unknown[] }> = [];

    mocks.sql.mockImplementation(async (parts: TemplateStringsArray, ...values: unknown[]) => {
      const q = parts.join("?").toLowerCase();
      if (q.includes("from casting_sessions c")) {
        return [{
          id: castingId, casting_id: castingId, user_id: "user-1", deleted_at: null,
          generation_epoch: 0, lifecycle: "revealed", risk_status: "allowed", scene: "career",
          method: "three_coin", line_values: baseSnapshot.facts.lineValuesBottomUp,
          primary_hexagram_number: 11, moving_line_positions: [], relating_hexagram_number: null,
          algorithm_version: "three-coin-v1", classic_mapping_version: "king-wen-v1",
          result_hmac: resultHmac, result_hmac_key_version: "v1",
        }];
      }
      if (q.includes("from deep_reading_context_snapshots")) {
        return [{
          ciphertext: encrypted.ciphertext, iv: encrypted.iv, auth_tag: encrypted.authTag,
          encryption_key_version: encrypted.encryptionKeyVersion, snapshot_hash: snapshotHash,
        }];
      }
      if (q.includes("select * from generation_jobs")) {
        return [{
          id: jobId, casting_id: castingId, generation_epoch: 0, status: "running",
          lease_token: "lease-1", input_snapshot_hash: snapshotHash,
        }];
      }
      if (q.includes("select * from entitlement_reservations")) {
        return [{ id: reservationId, batch_id: "batch-1", user_id: "user-1" }];
      }
      if (q.includes("update generation_jobs")) {
        jobUpdateCalls.push({ query: q, values });
        return [];
      }
      return [];
    });

    const generationResult: ProviderGenerationResult = {
      output: validReport,
      deterministicFacts: baseSnapshot.facts,
      model: "deepseek/deepseek-v3",
      requestId: "req-gateway-123",
      tokenUsage: { input: 1200, output: 450, total: 1650 },
    };

    const reviewDecision: OutputReviewDecision = {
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

    await expect(finalizeDeepReadingStep({
      castingId,
      jobId,
      reservationId,
      idempotencyKey,
      generationEpoch: 0,
      inputSnapshotHash: snapshotHash,
      leaseToken: "lease-1",
      generationResult,
      reviewDecision,
    })).resolves.toEqual({ success: true });

    expect(jobUpdateCalls).toHaveLength(1);
    expect(jobUpdateCalls[0]?.query).toContain("model_identifier");
    expect(jobUpdateCalls[0]?.query).toContain("provider_request_identifier");
    expect(jobUpdateCalls[0]?.query).toContain("token_usage");
    expect(jobUpdateCalls[0]?.values).toContain("deepseek/deepseek-v3");
    expect(jobUpdateCalls[0]?.values).toContain("req-gateway-123");
    expect(jobUpdateCalls[0]?.values).toContain(JSON.stringify({ input: 1200, output: 450, total: 1650 }));
  });

  it("resolves controlled [[fact:...]] references and allows at most one bounded factual-correction retry within the same lease", async () => {
    const { buildDeepReadingKnowledgeBundle } = await import("@/server/generation/deep-reading-knowledge");
    const xiaoGuoFacts = {
      method: "three_coin" as const,
      algorithmVersion: "three-coin-v1",
      classicMappingVersion: "king-wen-v1",
      lineValuesBottomUp: [8, 8, 9, 9, 8, 8] as [8, 8, 9, 9, 8, 8],
      primaryHexagramNumber: 62,
      movingLinePositions: [3, 4],
      relatingHexagramNumber: 2,
      readingVariant: "multiple_moving" as const,
    };
    const xiaoGuoKnowledge = await buildDeepReadingKnowledgeBundle(xiaoGuoFacts);
    const baseXiaoGuoReport = {
      schemaVersion: "deep-reading-v3" as const,
      readingVariant: "multiple_moving" as const,
      directAnswer: "此刻宜小不宜大，先在现职做低成本可验证的小调整，同时以可撤回的方式了解外部机会，再根据事实决定去留。",
      whyThisReading: "本卦小过，结构为山下有雷，动爻落在第三、四爻，提醒先防隐患再观察坤卦的承接与显形。",
      whatMattersMost: ["分辨具体隐患与泛化不安，保持刚好够用的分寸。"],
      whatToDoNext: ["列出三项可核实的现职问题并在两到四周内观察实际回应。"],
      uncertaintyAndBoundaries: "卦象仅作为结构性思考参考，无法核实你当前公司的真实经营状况、外部机会与个人财务缓冲条件，不构成确定性预测。",
      interpretiveBasisReferences: [{ evidenceId: "primary.judgment" }, { evidenceId: "primary.line.3.classical" }],
      disclaimer: "本解读仅用于结合卦象的个人思考与参考，不构成确定性预测或专业建议。",
    };

    // Case A: 1st attempt fails deterministic fact guard ("山下有雷"), 2nd attempt uses [[fact:...]] and succeeds
    mocks.sql.mockResolvedValue([{ active: true }]);
    mocks.providerGenerate.mockReset();
    mocks.providerGenerate
      .mockResolvedValueOnce({
        output: baseXiaoGuoReport,
        deterministicFacts: xiaoGuoFacts,
        provider: "openai",
        model: "gpt-6.2-sol",
        requestId: "req-try-1",
        tokenUsage: { input: 2000, output: 1000, total: 3000, reasoning: 600, visibleOutput: 400 },
        costMetadata: { provider: "openai", requestedModel: "gpt-6.2-sol", actualModel: "gpt-6.2-sol", reasoningEffort: "medium", thinkingType: null },
      })
      .mockResolvedValueOnce({
        output: {
          ...baseXiaoGuoReport,
          whyThisReading: "本卦为[[fact:primary.full_name]]（[[fact:primary.trigrams]]），大象云“[[fact:primary.image]]”，动爻落在[[fact:primary.line.3.label]]与[[fact:primary.line.4.label]]，之卦为[[fact:relating.name]]。",
        },
        deterministicFacts: xiaoGuoFacts,
        provider: "openai",
        model: "gpt-6.2-sol",
        requestId: "req-try-2",
        tokenUsage: { input: 2200, output: 900, total: 3100, reasoning: 500, visibleOutput: 400 },
        costMetadata: { provider: "openai", requestedModel: "gpt-6.2-sol", actualModel: "gpt-6.2-sol", reasoningEffort: "medium", thinkingType: null },
      });

    const recovered = await generateDeepReadingStep({
      providerInput: {
        castingId,
        question: "我现在应该继续留在目前的公司，还是主动寻找新的职业机会？",
        facts: xiaoGuoFacts,
        locale: "zh-Hans",
        knowledge: xiaoGuoKnowledge,
      },
      jobId,
      leaseToken: "lease-1",
    });

    expect(mocks.providerGenerate).toHaveBeenCalledTimes(2);
    expect(mocks.providerGenerate.mock.calls[1]?.[0]?.correctionFeedback).toContain("GREAT_IMAGE_MISMATCH");
    expect((recovered.output as { whyThisReading: string }).whyThisReading).toContain("山上有雷，小过");
    expect((recovered.output as { whyThisReading: string }).whyThisReading).toContain("上震（雷）下艮（山）");
    expect((recovered.output as { whyThisReading: string }).whyThisReading).not.toContain("[[fact:");
    expect(recovered.tokenUsage).toEqual({
      input: 4200,
      output: 1900,
      total: 6100,
      reasoning: 1100,
      visibleOutput: 800,
    });
    expect(recovered.costMetadata).toMatchObject({
      deterministicFactRetryCount: 1,
      resolvedFactRefCount: 6,
    });

    // Case B: both attempts fail deterministic fact check -> FatalError after max 2 attempts (no 3rd call)
    mocks.providerGenerate.mockReset();
    mocks.providerGenerate
      .mockResolvedValueOnce({ output: baseXiaoGuoReport, deterministicFacts: xiaoGuoFacts })
      .mockResolvedValueOnce({ output: baseXiaoGuoReport, deterministicFacts: xiaoGuoFacts });

    await expect(generateDeepReadingStep({
      providerInput: {
        castingId,
        question: "我现在应该继续留在目前的公司，还是主动寻找新的职业机会？",
        facts: xiaoGuoFacts,
        locale: "zh-Hans",
        knowledge: xiaoGuoKnowledge,
      },
      jobId,
      leaseToken: "lease-1",
    })).rejects.toSatisfy((err: unknown) => err instanceof FatalError && err.message === "DEEP_READING_FACT_CHECK_FAILED");
    expect(mocks.providerGenerate).toHaveBeenCalledTimes(2);
  });
});
