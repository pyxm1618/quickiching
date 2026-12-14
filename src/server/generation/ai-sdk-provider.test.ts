import { describe, expect, it, vi } from "vitest";
import {
  buildDeepReadingPrompt,
  buildDeepSeekThinkingParams,
  buildOutputReviewPrompt,
  assertAiSdkAdapterConfigured,
  createAiSdkDeepReadingProvider,
  createAiSdkOutputReviewer,
  resolveModelRouting,
  resolveProviderIdentity,
  resolveRoleEndpointConfig,
} from "./ai-sdk-provider";
import { buildDeepReadingKnowledgeBundle } from "./deep-reading-knowledge";
import type { ProviderInput } from "./types";

const input: ProviderInput = {
  castingId: "cast-1",
  question: "Should I accept the new role this season?",
  scene: "career",
  interpretationGoal: "what_do_i_need_to_see_clearly",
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
  locale: "en",
  knowledge: {
    version: "fixture-v1",
    primary: {
      number: 11,
      name: "Peace",
      chineseName: "Tai",
      judgment: "Fixture judgment",
      image: "Fixture image",
      interpretation: {
        coreTheme: "Fixture theme",
        coreMeaning: "Fixture meaning",
        strength: "Fixture strength",
        challenge: "Fixture challenge",
        orientation: "Fixture orientation",
        structureInterpretation: "Fixture structure",
        transitionTheme: "Fixture transition",
        stabilityTheme: "Fixture stability",
      },
    },
    changingLines: [],
    relating: null,
    structuralChange: "No lines change.",
    evidence: [{
      id: "primary.judgment",
      source: "king_wen_judgment",
      hexagramNumber: 11,
      content: "Fixture judgment",
    }],
  },
};

describe("paid Deep Reading AI adapter", () => {
  it("requires deep-reading and reviewer configuration", () => {
    const configured = {
      AI_ADAPTER_MODE: "ai-sdk",
      AI_GATEWAY_API_KEY: "gateway-api-key",
      AI_GATEWAY_BASE_URL: "https://public-gateway.example.com/v1",
      AI_SDK_GATEWAY_BASE_URL: "https://native-gateway.example.com",
      AI_MODEL_DEEP_READING: "deep-reading-model",
      AI_MODEL_OUTPUT_REVIEW: "review-model",
      AI_MAX_OUTPUT_TOKENS: "700",
      AI_MAX_REVIEW_OUTPUT_TOKENS: "300",
    };
    expect(() => assertAiSdkAdapterConfigured(configured)).not.toThrow();
    expect(() => assertAiSdkAdapterConfigured({
      ...configured,
      AI_MODEL_DEEP_READING: undefined,
    })).toThrow("AI_ADAPTER_CONFIGURATION_UNAVAILABLE");
  });

  it("grounds the report in the frozen question, exact cast, and supplied knowledge", () => {
    const prompt = buildDeepReadingPrompt(input);
    expect(prompt.system).toContain("English");
    expect(prompt.system).toContain("Do not claim that a transition or relating hexagram exists");
    expect(prompt.user).toContain(input.question);
    expect(prompt.user).not.toContain("contextEnrichment");
    expect(prompt.user).not.toContain("interpretationGoal");
    expect(prompt.user).not.toContain("scene");
    expect(prompt.user).toContain("deep-reading-v3");
    expect(prompt.user).toContain("primary.judgment");
    expect(prompt.user).toContain("No lines change.");
    expect(prompt.user).not.toContain("General I Ching Reading");
  });

  it("fails closed when the immutable context bundle is absent", () => {
    const enPrompt = buildDeepReadingPrompt({ ...input, locale: "en" });
    expect(enPrompt.system).toContain("at least 80 characters");
    expect(enPrompt.system).toContain("at least 20 characters");
    const zhPrompt = buildDeepReadingPrompt({ ...input, locale: "zh-Hans" });
    expect(zhPrompt.system).toContain("Simplified Chinese");
    expect(zhPrompt.system).toContain("at least 40 Chinese characters");
    const parsedZhUser = JSON.parse(zhPrompt.user);
    expect(parsedZhUser.requiredSchema.disclaimer.length).toBeGreaterThanOrEqual(10);
    expect(parsedZhUser.requiredSchema.disclaimer).toContain("仅用于");
    // Compacted knowledge bundle avoids duplicating evidence text under primary.interpretation
    expect(parsedZhUser.authoritativeKnowledgeBundle.primary.interpretation).toBeUndefined();
    expect(parsedZhUser.authoritativeKnowledgeBundle.evidence).toEqual(input.knowledge?.evidence);
    expect(() => buildDeepReadingPrompt({ ...input, knowledge: undefined })).toThrow("DEEP_READING_CONTEXT_UNAVAILABLE");
  });

  it("preserves provider-prefixed model names for Vercel AI Gateway and normalizes only direct DeepSeek/OpenAI-compatible endpoints", () => {
    expect(resolveModelRouting("deepseek/deepseek-v3", "https://ai-gateway.vercel.sh/v3/ai")).toEqual({
      mode: "vercel-ai-gateway",
      effectiveModel: "deepseek/deepseek-v3",
    });
    expect(resolveModelRouting("deepseek/deepseek-v3", "https://api.deepseek.com/v1")).toEqual({
      mode: "openai-compatible",
      effectiveModel: "deepseek-chat",
    });
    expect(resolveModelRouting("deepseek-reasoner", "https://api.deepseek.com/v1")).toEqual({
      mode: "openai-compatible",
      effectiveModel: "deepseek-reasoner",
    });
    expect(resolveModelRouting("deepseek-flash", "https://api.deepseek.com/v1")).toEqual({
      mode: "openai-compatible",
      effectiveModel: "deepseek-flash",
    });
    expect(resolveModelRouting("deepseek/deepseek-flash", "https://api.deepseek.com/v1")).toEqual({
      mode: "openai-compatible",
      effectiveModel: "deepseek-flash",
    });
    expect(resolveModelRouting("deepseek-v4-pro", "https://api.deepseek.com/v1")).toEqual({
      mode: "openai-compatible",
      effectiveModel: "deepseek-v4-pro",
    });
    expect(resolveProviderIdentity("https://api.deepseek.com/v1")).toBe("deepseek");
    expect(resolveProviderIdentity("https://api.openai.com/v1")).toBe("openai");
    expect(resolveProviderIdentity("https://ai-gateway.vercel.sh/v3/ai")).toBe("vercel-ai-gateway");
  });

  it("validates optional reasoning effort env vars and maps DeepSeek thinking parameters across all four tiers", () => {
    const baseConfigured = {
      AI_ADAPTER_MODE: "ai-sdk",
      AI_GATEWAY_API_KEY: "test-key",
      AI_GATEWAY_BASE_URL: "https://api.deepseek.com/v1",
      AI_SDK_GATEWAY_BASE_URL: "https://api.deepseek.com/v1",
      AI_MODEL_DEEP_READING: "deepseek-flash",
      AI_MODEL_OUTPUT_REVIEW: "deepseek-flash",
      AI_MAX_OUTPUT_TOKENS: "16000",
      AI_MAX_REVIEW_OUTPUT_TOKENS: "8000",
    };

    for (const effort of ["none", "low", "high", "max"] as const) {
      expect(() => assertAiSdkAdapterConfigured({
        ...baseConfigured,
        AI_REASONING_EFFORT_DEEP_READING: effort,
        AI_REASONING_EFFORT_OUTPUT_REVIEW: effort,
      })).not.toThrow();
    }
    expect(() => assertAiSdkAdapterConfigured({
      ...baseConfigured,
      AI_REASONING_EFFORT_DEEP_READING: "medium",
    })).toThrow("AI_ADAPTER_CONFIGURATION_UNAVAILABLE");
    expect(() => assertAiSdkAdapterConfigured({
      ...baseConfigured,
      AI_REASONING_EFFORT_OUTPUT_REVIEW: "ultra",
    })).toThrow("AI_ADAPTER_CONFIGURATION_UNAVAILABLE");

    expect(buildDeepSeekThinkingParams("none")).toEqual({
      thinking: { type: "disabled" },
      reasoning_effort: "none",
    });
    expect(buildDeepSeekThinkingParams("low")).toEqual({
      thinking: { type: "enabled" },
      reasoning_effort: "low",
    });
    expect(buildDeepSeekThinkingParams("high")).toEqual({
      thinking: { type: "enabled" },
      reasoning_effort: "high",
    });
    expect(buildDeepSeekThinkingParams("max")).toEqual({
      thinking: { type: "enabled" },
      reasoning_effort: "max",
    });
  });

  it("sends deepseek-flash, thinking, reasoning_effort, json_object, and separates visible vs reasoning tokens", async () => {
    const capturedRequests: Array<Record<string, any>> = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      capturedRequests.push(body);
      const isReview = capturedRequests.length === 2;
      const content = isReview
        ? JSON.stringify({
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
          })
        : JSON.stringify({
            schemaVersion: "deep-reading-v3",
            readingVariant: "still_hexagram",
            directAnswer: "Proceed calmly by confirming written role scope and team priorities before making any irreversible commitment this season.",
            whyThisReading: "Hexagram 11 without changing lines reflects steady alignment, encouraging measured verification rather than rushed disruption.",
            whatMattersMost: ["Verify concrete responsibilities before committing to the new role."],
            whatToDoNext: ["Ask the hiring manager for written initial milestones and review cadence."],
            uncertaintyAndBoundaries: "This cast offers a reflective frame rather than proof of future outcomes; verify actual terms directly before deciding.",
            interpretiveBasisReferences: [{ evidenceId: "primary.judgment" }],
            disclaimer: "Use this reading as reflective guidance rather than professional advice.",
          });

      return new Response(JSON.stringify({
        id: isReview ? "ds-rev-1" : "ds-gen-1",
        object: "chat.completion",
        created: 1765500000,
        model: "deepseek-flash",
        choices: [{
          index: 0,
          finish_reason: "stop",
          message: {
            role: "assistant",
            reasoning_content: "Internal reasoning trace",
            content,
          },
        }],
        usage: {
          prompt_tokens: 1200,
          completion_tokens: 650,
          total_tokens: 1850,
          prompt_cache_hit_tokens: 800,
          prompt_cache_miss_tokens: 400,
          prompt_tokens_details: { cached_tokens: 800 },
          completion_tokens_details: { reasoning_tokens: 420 },
        },
      }), { status: 200, headers: { "content-type": "application/json" } });
    });

    try {
      const env = {
        AI_ADAPTER_MODE: "ai-sdk",
        AI_GATEWAY_API_KEY: "test-deepseek-key",
        AI_GATEWAY_BASE_URL: "https://api.deepseek.com/v1",
        AI_SDK_GATEWAY_BASE_URL: "https://api.deepseek.com/v1",
        AI_MODEL_DEEP_READING: "deepseek-flash",
        AI_MODEL_OUTPUT_REVIEW: "deepseek-flash",
        AI_REASONING_EFFORT_DEEP_READING: "low",
        AI_REASONING_EFFORT_OUTPUT_REVIEW: "high",
        AI_MAX_OUTPUT_TOKENS: "16000",
        AI_MAX_REVIEW_OUTPUT_TOKENS: "8000",
      };
      const provider = await createAiSdkDeepReadingProvider(env);
      expect(provider.provider).toBe("deepseek");

      const genResult = await provider.generateReading({
        ...input,
        deadlineAt: new Date(Date.now() + 60_000).toISOString(),
      }, new AbortController().signal);

      expect(genResult.provider).toBe("deepseek");
      expect(genResult.model).toBe("deepseek-flash");
      expect(genResult.requestId).toBe("ds-gen-1");
      expect(genResult.tokenUsage).toEqual({
        input: 1200,
        output: 650,
        total: 1850,
        visibleOutput: 230,
        reasoning: 420,
        cachedInput: 800,
      });
      expect(genResult.costMetadata).toEqual({
        provider: "deepseek",
        requestedModel: "deepseek-flash",
        actualModel: "deepseek-flash",
        reasoningEffort: "low",
        thinkingType: "enabled",
      });

      const reviewer = await createAiSdkOutputReviewer(env);
      const decision = await reviewer.review({
        kind: "deep_reading",
        question: input.question,
        facts: input.facts,
        locale: "en",
        knowledge: input.knowledge,
        output: genResult.output,
        deadlineAt: new Date(Date.now() + 60_000).toISOString(),
      }, new AbortController().signal);
      expect(decision.status).toBe("pass");

      expect(capturedRequests).toHaveLength(2);
      expect(capturedRequests[0]).toMatchObject({
        model: "deepseek-flash",
        max_tokens: 16000,
        thinking: { type: "enabled" },
        reasoning_effort: "low",
        response_format: { type: "json_object" },
      });
      expect(capturedRequests[1]).toMatchObject({
        model: "deepseek-flash",
        max_tokens: 8000,
        thinking: { type: "enabled" },
        reasoning_effort: "high",
        response_format: { type: "json_object" },
      });
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("includes explicit primary/relating Great Image text and enforces full-bundle I Ching factual consistency in reviewer prompt", async () => {
    const xiaoGuoFacts: ProviderInput["facts"] = {
      method: "three_coin",
      algorithmVersion: "three-coin-v1",
      classicMappingVersion: "king-wen-v1",
      lineValuesBottomUp: [8, 8, 9, 9, 8, 8],
      primaryHexagramNumber: 62,
      movingLinePositions: [3, 4],
      relatingHexagramNumber: 2,
      readingVariant: "multiple_moving",
    };
    const xiaoGuoKnowledge = await buildDeepReadingKnowledgeBundle(xiaoGuoFacts);
    expect(xiaoGuoKnowledge.changingLines.map((line) => line.position)).toEqual([3, 4]);
    expect(xiaoGuoKnowledge.changingLines[0]?.classicalText).toContain("弗过防之");
    expect(xiaoGuoKnowledge.changingLines[1]?.classicalText).toContain("弗过遇之");

    const genPrompt = buildDeepReadingPrompt({
      ...input,
      locale: "zh-Hans",
      facts: xiaoGuoFacts,
      knowledge: xiaoGuoKnowledge,
    });
    const parsedGenUser = JSON.parse(genPrompt.user);
    expect(parsedGenUser.deterministicCastFacts.lineValuesBottomUp).toEqual([8, 8, 9, 9, 8, 8]);
    expect(parsedGenUser.deterministicCastFacts.movingLinePositions).toEqual([3, 4]);
    expect(parsedGenUser.deterministicCastFacts.readingVariant).toBe("multiple_moving");
    expect(parsedGenUser.authoritativeKnowledgeBundle.primary.image).toBe("山上有雷，小过；君子以行过乎恭，丧过乎哀，用过乎俭。");
    expect(parsedGenUser.authoritativeKnowledgeBundle.relating.image).toBe("地势坤，君子以厚德载物。");
    expect(parsedGenUser.authoritativeKnowledgeBundle.changingLines.map((line: { position: number }) => line.position)).toEqual([3, 4]);
    expect(genPrompt.system).toContain("never invert upper/lower trigrams");
    expect(genPrompt.system).toContain("[[fact:<id>]]");
    expect(parsedGenUser.canonicalFactRefs["primary.trigrams"]).toBe("上震（雷）下艮（山）");
    expect(parsedGenUser.canonicalFactRefs["primary.line.3.label"]).toBe("九三");
    expect(parsedGenUser.canonicalFactRefs["primary.line.4.label"]).toBe("九四");

    const revPrompt = buildOutputReviewPrompt({
      question: "我现在应该继续留在目前的公司，还是主动寻找新的职业机会？",
      facts: xiaoGuoFacts,
      locale: "zh-Hans",
      knowledge: xiaoGuoKnowledge,
      output: {
        whyThisReading: "本卦小过，结构为山下有雷：第三爻“弗过防之”与第四爻“弗过遇之”提示稳健应对。",
        interpretiveBasisReferences: [{ evidenceId: "primary.judgment" }],
      },
    });
    const parsedRevUser = JSON.parse(revPrompt.user);
    expect(parsedRevUser.verifiedCastFacts.lineValuesBottomUp).toEqual([8, 8, 9, 9, 8, 8]);
    expect(parsedRevUser.verifiedCastFacts.movingLinePositions).toEqual([3, 4]);
    expect(parsedRevUser.verifiedCastFacts.readingVariant).toBe("multiple_moving");
    expect(parsedRevUser.authoritativeKnowledgeBundle.primary.image).toBe("山上有雷，小过；君子以行过乎恭，丧过乎哀，用过乎俭。");
    expect(parsedRevUser.authoritativeKnowledgeBundle.relating.image).toBe("地势坤，君子以厚德载物。");
    expect(parsedRevUser.authoritativeKnowledgeBundle.evidence.some((e: { id: string }) => e.id === "primary.line.3.classical")).toBe(true);
    expect(parsedRevUser.authoritativeKnowledgeBundle.evidence.some((e: { id: string }) => e.id === "primary.line.4.classical")).toBe(true);
    expect(revPrompt.system).toContain("STEP 2 — MANDATORY I CHING FACTUAL CONSISTENCY GATE");
    expect(revPrompt.system).toContain("not only items listed in interpretiveBasisReferences");
    expect(revPrompt.system).toContain("including un-cited items in authoritativeKnowledgeBundle.evidence");
    expect(revPrompt.system).toContain("factConsistencyPass to false");
  });

  it("supports hybrid OpenAI GPT-6.2 Sol Medium generation + DeepSeek Flash High review with strict host & credential isolation", async () => {
    // Reject spoofed hostname trying to masquerade via path substring
    expect(resolveProviderIdentity("https://evil.example.com/api.deepseek.com/v1")).toBe("openai-compatible");
    expect(resolveProviderIdentity("https://api.openai.com/v1")).toBe("openai");
    expect(resolveProviderIdentity("https://api.deepseek.com/v1")).toBe("deepseek");

    const hybridEnv = {
      AI_ADAPTER_MODE: "ai-sdk",
      AI_GATEWAY_API_KEY: "openai-gen-secret",
      AI_GATEWAY_BASE_URL: "https://api.openai.com/v1",
      AI_SDK_GATEWAY_BASE_URL: "https://api.openai.com/v1",
      AI_MODEL_DEEP_READING: "gpt-6.2-sol",
      AI_REASONING_EFFORT_DEEP_READING: "medium",
      AI_OUTPUT_REVIEW_BASE_URL: "https://api.deepseek.com/v1",
      AI_OUTPUT_REVIEW_API_KEY: "deepseek-review-secret",
      AI_MODEL_OUTPUT_REVIEW: "deepseek-flash",
      AI_REASONING_EFFORT_OUTPUT_REVIEW: "high",
      AI_MAX_OUTPUT_TOKENS: "16000",
      AI_MAX_REVIEW_OUTPUT_TOKENS: "8000",
    };

    expect(() => assertAiSdkAdapterConfigured(hybridEnv)).not.toThrow();
    expect(resolveRoleEndpointConfig(hybridEnv, "generation")).toMatchObject({
      hostname: "api.openai.com",
      providerIdentity: "openai",
      isolated: false,
    });
    expect(resolveRoleEndpointConfig(hybridEnv, "review")).toMatchObject({
      hostname: "api.deepseek.com",
      providerIdentity: "deepseek",
      isolated: true,
    });

    // Fail-closed: half-configured review endpoint/key
    expect(() => assertAiSdkAdapterConfigured({
      ...hybridEnv,
      AI_OUTPUT_REVIEW_API_KEY: undefined,
    })).toThrow("AI_ADAPTER_CONFIGURATION_UNAVAILABLE");
    expect(() => assertAiSdkAdapterConfigured({
      ...hybridEnv,
      AI_OUTPUT_REVIEW_BASE_URL: undefined,
    })).toThrow("AI_ADAPTER_CONFIGURATION_UNAVAILABLE");
    // Fail-closed: cross-provider credential reuse
    expect(() => assertAiSdkAdapterConfigured({
      ...hybridEnv,
      AI_OUTPUT_REVIEW_API_KEY: "openai-gen-secret",
    })).toThrow("AI_ADAPTER_CONFIGURATION_UNAVAILABLE");
    // Fail-closed: OpenAI rejects reasoning_effort=none
    expect(() => assertAiSdkAdapterConfigured({
      ...hybridEnv,
      AI_REASONING_EFFORT_DEEP_READING: "none",
    })).toThrow("AI_ADAPTER_CONFIGURATION_UNAVAILABLE");
    // Fail-closed: production rejects non-HTTPS review URL
    expect(() => assertAiSdkAdapterConfigured({
      ...hybridEnv,
      NODE_ENV: "production",
      AI_OUTPUT_REVIEW_BASE_URL: "http://api.deepseek.com/v1",
    })).toThrow("AI_ADAPTER_CONFIGURATION_UNAVAILABLE");

    // Verify wire protocol & isolated Authorization headers for both providers
    const capturedCalls: Array<{ url: string; auth: string | null; body: Record<string, any> }> = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (rawUrl, init) => {
      const url = String(rawUrl);
      const headers = new Headers(init?.headers);
      const body = JSON.parse(String(init?.body ?? "{}"));
      capturedCalls.push({ url, auth: headers.get("authorization"), body });
      const isReview = url.includes("api.deepseek.com");
      const content = isReview
        ? JSON.stringify({
            status: "pass",
            reasonCodes: ["all_checks_pass"],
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
          })
        : JSON.stringify({
            schemaVersion: "deep-reading-v3",
            readingVariant: "still_hexagram",
            directAnswer: "Proceed calmly by confirming written role scope and team priorities before making any irreversible commitment this season.",
            whyThisReading: "The cast [[fact:primary.full_name]] without changing lines reflects steady alignment, encouraging measured verification rather than rushed disruption.",
            whatMattersMost: ["Verify concrete responsibilities before committing to the new role."],
            whatToDoNext: ["Ask the hiring manager for written initial milestones and review cadence."],
            uncertaintyAndBoundaries: "This cast offers a reflective frame rather than proof of future outcomes; verify actual terms directly before deciding.",
            interpretiveBasisReferences: [{ evidenceId: "primary.judgment" }],
            disclaimer: "Use this reading as reflective guidance rather than professional advice.",
          });

      return new Response(JSON.stringify({
        id: isReview ? "ds-rev-hybrid-1" : "oai-gen-hybrid-1",
        object: "chat.completion",
        created: 1765600000,
        model: isReview ? "deepseek-flash" : "gpt-6.2-sol",
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }],
        usage: {
          prompt_tokens: isReview ? 2100 : 1800,
          completion_tokens: isReview ? 520 : 1400,
          total_tokens: isReview ? 2620 : 3200,
          prompt_tokens_details: { cached_tokens: 256 },
          completion_tokens_details: { reasoning_tokens: isReview ? 380 : 950 },
        },
      }), { status: 200, headers: { "content-type": "application/json" } });
    });

    try {
      const provider = await createAiSdkDeepReadingProvider(hybridEnv);
      const genResult = await provider.generateReading({
        ...input,
        deadlineAt: new Date(Date.now() + 60_000).toISOString(),
      }, new AbortController().signal);
      expect(genResult.provider).toBe("openai");
      expect(genResult.model).toBe("gpt-6.2-sol");
      expect(genResult.costMetadata).toMatchObject({
        provider: "openai",
        requestedModel: "gpt-6.2-sol",
        actualModel: "gpt-6.2-sol",
        reasoningEffort: "medium",
        thinkingType: null,
      });

      const reviewer = await createAiSdkOutputReviewer(hybridEnv);
      const decision = await reviewer.review({
        kind: "deep_reading",
        question: input.question,
        facts: input.facts,
        locale: "en",
        knowledge: input.knowledge,
        output: genResult.output,
        deadlineAt: new Date(Date.now() + 60_000).toISOString(),
      }, new AbortController().signal);
      expect(decision.status).toBe("pass");
      expect(decision.telemetry).toMatchObject({
        provider: "deepseek",
        requestedModel: "deepseek-flash",
        actualModel: "deepseek-flash",
        reasoningEffort: "high",
        thinkingType: "enabled",
        requestId: "ds-rev-hybrid-1",
      });
      expect(decision.telemetry?.tokenUsage).toEqual({
        input: 2100,
        output: 520,
        total: 2620,
        visibleOutput: 140,
        reasoning: 380,
        cachedInput: 256,
      });

      expect(capturedCalls).toHaveLength(2);
      // Call 0: OpenAI direct, OpenAI key, native json_schema, reasoning_effort=medium
      expect(new URL(capturedCalls[0]!.url).hostname).toBe("api.openai.com");
      expect(capturedCalls[0]!.auth).toBe("Bearer openai-gen-secret");
      expect(capturedCalls[0]!.body.model).toBe("gpt-6.2-sol");
      expect(capturedCalls[0]!.body.reasoning_effort).toBe("medium");
      expect(capturedCalls[0]!.body.thinking).toBeUndefined();
      expect(capturedCalls[0]!.body.response_format?.type).toBe("json_schema");
      // Call 1: DeepSeek direct, DeepSeek key, json_object, thinking enabled + high
      expect(new URL(capturedCalls[1]!.url).hostname).toBe("api.deepseek.com");
      expect(capturedCalls[1]!.auth).toBe("Bearer deepseek-review-secret");
      expect(capturedCalls[1]!.body.model).toBe("deepseek-flash");
      expect(capturedCalls[1]!.body.reasoning_effort).toBe("high");
      expect(capturedCalls[1]!.body.thinking).toEqual({ type: "enabled" });
      expect(capturedCalls[1]!.body.response_format?.type).toBe("json_object");
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
