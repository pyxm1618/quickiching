"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { LoaderCircle } from "lucide-react";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildHexagramResult } from "@/domain/casting/hexagrams/compute";
import { buildPublicReading } from "@/domain/public-reading/reading";
import { RitualRevealTransition } from "@/components/public-reading/ritual-reveal-transition";
import { ResultChoiceView } from "@/components/reading-result/result-choice-client";
import type { LocalizedReadingContent } from "@/content/mei-hua-yi-shu/types";
import type { HexagramInterpretationBundle } from "@/domain/interpretation/v2/types";
import { loadHexagramInterpretation } from "@/domain/interpretation/v2/load-interpretation";
import { EN_UI_DICTIONARY } from "@/i18n/dictionaries/en";
import { ZH_HANS_UI_DICTIONARY } from "@/i18n/dictionaries/zh-Hans";
import type {
  AiDeepReadingViewModel,
  DeepReadingPresentationContext,
} from "@/domain/generation/deep-reading-view-model";
import { buildPricingHref, buildResultSigninHref } from "@/lib/commercial-navigation";
import { evaluateRisk } from "@/domain/risk/engine";
import styles from "@/components/three-coin-result/result-page.module.css";
import { publicReadingSaveInput, clearCompletedReadingForRestart } from "@/lib/completed-public-reading";
import { readPendingCompletedReading, removePendingCompletedReading } from "@/lib/pending-completed-reading";
import { resolveReadingIdentity, serverBackedReadingEvidence } from "@/lib/reading-identity";
import type { PublicReading, PublicReadingEvidence, PublicReadingMethod } from "@/domain/public-reading/types";
import type { LineValue } from "@/domain/casting/types";
import type { YarrowChange, YarrowLineResult } from "@/domain/casting/yarrow/algorithm";

const PublicReadingResult = dynamic(() =>
  import("@/components/public-reading/public-reading-result").then((module) => module.PublicReadingResult),
);
const AiDeepReadingResult = dynamic(() =>
  import("@/components/three-coin-result/ai-deep-reading-result").then((module) => module.AiDeepReadingResult),
);
const AiDeepReadingState = dynamic(() =>
  import("@/components/three-coin-result/ai-deep-reading-result").then((module) => module.AiDeepReadingState),
);
const DeepReadingNeedCredits = dynamic(() =>
  import("@/components/commercial/deep-reading-need-credits").then((module) => module.DeepReadingNeedCredits),
);

import { meiHuaFromNumberAndTime } from "@/domain/casting/mei-hua/number-time";
export type ResultState =
  | { kind: "loading" }
  | { kind: "empty" }
  | { kind: "ready"; lineValues: number[]; question?: string; createdAt?: string }
  | { kind: "error"; code: string };

export type ReadingResultClientProps = {
  initialSessionId?: string;
  pageMode?: "free" | "deep";
  initialUser?: { id: string; email: string } | null;
  initialCredits?: number;
  locale?: "en" | "zh-Hans";
  initialState?: ResultState;
  initialInterpretationBundles?: { primary?: HexagramInterpretationBundle; relating?: HexagramInterpretationBundle | null };
  initialLocalizedContent?: LocalizedReadingContent;
  initialCastingView?: {
    castingId: string;
    method?: "three_coin" | "yarrow_stalk" | "mei_hua_number_time" | "manual";
    algorithmVersion?: string;
    methodCalculation?: unknown;
    createdAt?: string;
    context: string;
    lineValuesBottomUp: number[] | null;
    deepReadingViewModel?: AiDeepReadingViewModel | null;
    deepReadingContext?: DeepReadingPresentationContext | null;
    activeJobStatus?: "queued" | "running" | null;
    owns: boolean;
  } | null;
};

export function initialReadingResultState({
  initialState,
  initialCastingView,
}: Pick<ReadingResultClientProps, "initialState" | "initialCastingView">): ResultState {
  if (initialState) return initialState;
  if (
    initialCastingView?.owns
    && initialCastingView.lineValuesBottomUp
    && initialCastingView.lineValuesBottomUp.length === 6
  ) {
    return {
      kind: "ready",
      lineValues: [...initialCastingView.lineValuesBottomUp],
      question: initialCastingView.context || undefined,
      createdAt: initialCastingView.createdAt,
    };
  }
  return { kind: "loading" };
}

type DeepStatus = "idle" | "generating" | "completed" | "failed";
type PersistenceStatus = "idle" | "saving" | "saved" | "error";
export type ResultRevealGate = "auth-required" | "saving" | "save-error" | "reveal";

const MAX_DEEP_POLL_DURATION_MS = 6 * 60 * 1000;
const MAX_CONSECUTIVE_POLL_ERRORS = 6;

export function getResultRevealGate(input: {
  pageMode: "free" | "deep";
  authenticated: boolean;
  castingId: string | null;
  persistenceStatus: PersistenceStatus;
}): ResultRevealGate {
  // Free Reading is public product output. Account persistence is an enhancement,
  // not an authentication or durability prerequisite for revealing the cast.
  if (input.pageMode === "free") return "reveal";
  if (!input.authenticated) return "auth-required";
  if (input.castingId && input.persistenceStatus === "saved") return "reveal";
  if (input.persistenceStatus === "error") return "save-error";
  return "saving";
}
type DeepReadingStatusPayload = {
  status: "not_started" | "queued" | "running" | "completed" | "failed" | "timed_out";
  viewModel?: AiDeepReadingViewModel;
  context?: DeepReadingPresentationContext;
  availableCredits?: unknown;
  errorCode?: string;
};

export function getTerminalCreditReconciliation(
  status: DeepReadingStatusPayload["status"],
  availableCredits: unknown,
  reservedCreditCastingId: string | null,
  targetCastingId: string,
): { authoritativeCredits: number | null; clearReservationRef: boolean } {
  if (status !== "failed" && status !== "timed_out") {
    return { authoritativeCredits: null, clearReservationRef: false };
  }
  const authoritativeCredits = typeof availableCredits === "number"
    && Number.isSafeInteger(availableCredits)
    && availableCredits >= 0
    ? availableCredits
    : null;
  return {
    authoritativeCredits,
    clearReservationRef: reservedCreditCastingId === targetCastingId,
  };
}

function errorCode(error: unknown): string {
  return error instanceof Error ? error.message : "READING_UNAVAILABLE";
}

export function hasRequiredInterpretationBundles(
  primaryHexagram: number,
  relatingHexagram: number | null,
  bundles?: { primary?: HexagramInterpretationBundle; relating?: HexagramInterpretationBundle | null },
): boolean {
  const primaryReady = bundles?.primary?.hexagram.number === primaryHexagram;
  const relatingReady = relatingHexagram === null
    ? bundles?.relating === null
    : bundles?.relating?.hexagram.number === relatingHexagram;
  return Boolean(primaryReady && relatingReady);
}

function currentBrowserReturnPath(): string {
  if (typeof window === "undefined") return "/readings/result";
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}



export function ReadingResultClient({
  initialSessionId,
  pageMode = "free",
  initialUser = null,
  initialCredits = 0,
  initialInterpretationBundles,
  initialLocalizedContent,
  initialCastingView = null,
  initialState,
  locale = "en",
}: ReadingResultClientProps) {
  const zh = locale === "zh-Hans";
  const t = (en: string, cn: string) => zh ? cn : en;
  const resultSigninHref = (returnPath = currentBrowserReturnPath()) => zh
    ? "/zh/signin?callbackURL=" + encodeURIComponent(returnPath)
    : buildResultSigninHref(returnPath);
  const pricingHref = (returnPath: string) => zh
    ? "/zh/pricing?returnUrl=" + encodeURIComponent(returnPath)
    : buildPricingHref(returnPath);
  const [state, setState] = useState<ResultState>(() => initialReadingResultState({ initialState, initialCastingView }));
  const [completedReading, setCompletedReading] = useState<PublicReading | null>(null);
  const [clearError, setClearError] = useState<string | null>(null);
  const [clientCastingId, setClientCastingId] = useState<string | null>(null);
  const [browserInterpretationBundles, setBrowserInterpretationBundles] = useState<
    { primary?: HexagramInterpretationBundle; relating?: HexagramInterpretationBundle | null } | undefined
  >(undefined);
  const [failedBrowserInterpretationKey, setFailedBrowserInterpretationKey] = useState<string | null>(null);
  const [browserLocalizedContent, setBrowserLocalizedContent] = useState<LocalizedReadingContent | undefined>(undefined);
  const [browserLocalizedContentLoadFailed, setBrowserLocalizedContentLoadFailed] = useState(false);
  const [freeContentRetryNonce, setFreeContentRetryNonce] = useState(0);

  const [castingId, setCastingId] = useState<string | null>(
    initialCastingView?.owns ? initialCastingView.castingId : null,
  );
  const [persistenceStatus, setPersistenceStatus] = useState<PersistenceStatus>(
    initialCastingView?.owns ? "saved" : "idle",
  );
  const [user] = useState<{ id: string; email: string } | null>(initialUser);
  const [credits, setCredits] = useState<number>(initialCredits);
  const ownedInitialCastingView = initialCastingView?.owns ? initialCastingView : null;
  const initialActiveJob = ownedInitialCastingView?.activeJobStatus === "queued"
    || ownedInitialCastingView?.activeJobStatus === "running";
  const [deepStatus, setDeepStatus] = useState<DeepStatus>(
    ownedInitialCastingView?.deepReadingViewModel
      ? "completed"
      : initialActiveJob
        ? "generating"
        : "idle",
  );
  const [deepViewModel, setDeepViewModel] = useState<AiDeepReadingViewModel | null>(ownedInitialCastingView?.deepReadingViewModel ?? null);
  const [deepContext, setDeepContext] = useState<DeepReadingPresentationContext | null>(ownedInitialCastingView?.deepReadingContext ?? null);
  const reservedCreditCastingRef = useRef<string | null>(null);
  const unlockInFlightRef = useRef(false);
  const [submittingDeep, setSubmittingDeep] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const deepRisk = useMemo(() => evaluateRisk(deepContext?.question ?? (state.kind === "ready" ? state.question ?? "" : "")), [state, deepContext]);
  const deepRiskBlocked = deepRisk.status !== "allowed";
  const deepRiskMessage = deepRisk.status === "emergency_blocked"
    ? t("Deep Reading cannot handle an immediate safety crisis. If there is immediate danger, contact local emergency services now. In the U.S., call or text 988 for crisis support, or call 911 for immediate emergency help.", "深度解读无法处理紧急安全危机。如果存在即时危险，请立即联系当地紧急服务。在美国，可拨打或短信联系 988 获取危机支持；如需紧急救援请拨打 911。")
    : deepRisk.status === "needs_clarification"
      ? t("Deep Reading needs a clearer locked question before it can continue. Because this cast's question is locked and cannot be edited, start a new reading with a more specific question.", "深度解读需要更明确的锁定问题后才能继续。由于本次起卦的问题已锁定无法修改，请重新起卦并把问题表述得更具体。")
      : t("This question needs qualified professional support. Deep Reading is unavailable for this request; consult a qualified professional for medical, legal, or investment decisions.", "这个问题需要合格专业人士支持，本次无法提供深度解读。涉及医疗、法律或投资决策，请咨询相应的合格专业人士。");
  const resultReading = useMemo(() => {
    if (state.kind !== "ready") return null;
    const id = clientCastingId ?? castingId;
    if (completedReading) return completedReading;
    const method: PublicReadingMethod = initialCastingView?.method === "yarrow_stalk"
      ? "yarrow-stalks"
      : initialCastingView?.method === "mei_hua_number_time"
        ? "mei-hua-yi-shu"
        : initialCastingView?.method === "manual"
          ? "manual"
          : "three-coin";
    return buildPublicReading({
      ...(id ? { id } : {}),
      ...(state.createdAt ? { createdAt: state.createdAt } : {}),
      method,
      methodVersion: initialCastingView?.algorithmVersion,
      question: state.question,
      lineValuesBottomUp: state.lineValues,
      evidence: serverBackedReadingEvidence(method, state.lineValues, initialCastingView?.methodCalculation, initialCastingView?.method),
    });
  }, [castingId, clientCastingId, state, completedReading, initialCastingView?.method, initialCastingView?.algorithmVersion, initialCastingView?.methodCalculation]);
  const resultRevealGate = getResultRevealGate({
    pageMode,
    authenticated: Boolean(user),
    castingId,
    persistenceStatus,
  });
  const revealAllowed = resultRevealGate === "reveal";
  const initialInterpretationReady = resultReading
    ? hasRequiredInterpretationBundles(
        resultReading.primaryHexagram,
        resultReading.relatingHexagram,
        initialInterpretationBundles,
      )
    : false;
  // Only browser-session Pending[A] needs client-side Free preparation. A
  // server-owned saved casting is preloaded by ReadingPage and must not be
  // regated by this client fallback contract.
  const browserFreeContentRequired = pageMode === "free" && initialCastingView === null;
  const shouldPrepareBrowserInterpretation = browserFreeContentRequired
    && !zh
    && !initialInterpretationReady;
  const effectiveInterpretationBundles = initialInterpretationReady
    ? initialInterpretationBundles
    : browserInterpretationBundles;
  const effectiveLocalizedContent = initialLocalizedContent ?? browserLocalizedContent;
  const resultInterpretationKey = resultReading
    ? `${resultReading.id}:${resultReading.primaryHexagram}:${resultReading.relatingHexagram ?? "none"}`
    : null;
  const browserInterpretationReady = resultReading
    ? hasRequiredInterpretationBundles(
        resultReading.primaryHexagram,
        resultReading.relatingHexagram,
        effectiveInterpretationBundles,
      )
    : false;
  const browserInterpretationLoadFailed = resultInterpretationKey !== null
    && failedBrowserInterpretationKey === resultInterpretationKey;

  // Free Reading content preparation starts as soon as the exact completed cast
  // is available. It intentionally does not depend on durable-save completion,
  // so persistence and interpretation run in parallel.
  useEffect(() => {
    if (!shouldPrepareBrowserInterpretation || !resultReading || browserInterpretationReady || !resultInterpretationKey) return;
    let active = true;
    void Promise.all([
      loadHexagramInterpretation(resultReading.primaryHexagram),
      resultReading.relatingHexagram === null
        ? Promise.resolve(null)
        : loadHexagramInterpretation(resultReading.relatingHexagram),
    ])
      .then(([primary, relating]) => {
        if (active) {
          setBrowserInterpretationBundles({ primary, relating });
          setFailedBrowserInterpretationKey(null);
        }
      })
      .catch(() => {
        if (active) setFailedBrowserInterpretationKey(resultInterpretationKey);
      });
    return () => {
      active = false;
    };
  }, [
    browserInterpretationReady,
    freeContentRetryNonce,
    resultInterpretationKey,
    resultReading,
    shouldPrepareBrowserInterpretation,
  ]);

  // Chinese Free Reading uses its localized content bundle instead of the
  // English interpretation bundles. Prepare it during the same save window.
  useEffect(() => {
    if (
      !browserFreeContentRequired
      || !zh
      || initialLocalizedContent
      || browserLocalizedContent
      || !resultReading
    ) return;
    let active = true;
    void import("@/content/mei-hua-yi-shu/zh-Hans")
      .then(({ zhHansReadingContentFor }) => {
        if (!active) return;
        setBrowserLocalizedContent(zhHansReadingContentFor([
          resultReading.primaryHexagram,
          ...(resultReading.relatingHexagram === null ? [] : [resultReading.relatingHexagram]),
        ]));
        setBrowserLocalizedContentLoadFailed(false);
      })
      .catch(() => {
        if (active) setBrowserLocalizedContentLoadFailed(true);
      });
    return () => {
      active = false;
    };
  }, [
    browserLocalizedContent,
    freeContentRetryNonce,
    initialLocalizedContent,
    browserFreeContentRequired,
    resultReading,
    zh,
  ]);

  const freeContentReady = !browserFreeContentRequired
    || (zh ? Boolean(effectiveLocalizedContent) : browserInterpretationReady);
  const freeContentLoadFailed = browserFreeContentRequired
    && (zh ? browserLocalizedContentLoadFailed : browserInterpretationLoadFailed);
  const waitingForFreeContent = browserFreeContentRequired
    && state.kind === "ready"
    && resultReading !== null
    && !freeContentReady
    && !freeContentLoadFailed;

  function retryFreeContentPreparation() {
    setFailedBrowserInterpretationKey(null);
    setBrowserLocalizedContentLoadFailed(false);
    setFreeContentRetryNonce((value) => value + 1);
  }

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollRunRef = useRef(0);
  const pollInFlightRef = useRef(false);

  const stopPolling = useCallback(() => {
    pollRunRef.current += 1;
    if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    pollTimerRef.current = null;
  }, []);

  const startPolling = useCallback((targetCastingId: string) => {
    stopPolling();
    const runId = pollRunRef.current;
    const startedAt = Date.now();
    let transientFailures = 0;

    const schedule = (delay: number) => {
      if (runId !== pollRunRef.current) return;
      pollTimerRef.current = setTimeout(() => { void poll(); }, delay);
    };

    const poll = async () => {
      pollTimerRef.current = null;
      if (runId !== pollRunRef.current) return;
      if (Date.now() - startedAt >= MAX_DEEP_POLL_DURATION_MS) {
        setDeepStatus("failed");
        setActionError(zh
          ? "生成等待已超过 6 分钟。你可以刷新页面检查进度，或稍后在「我的解读」中查看。"
          : "Generation has taken longer than 6 minutes. Refresh to check progress, or check back later in My Readings.");
        return;
      }
      if (document.visibilityState === "hidden") {
        schedule(5000);
        return;
      }
      if (pollInFlightRef.current) {
        schedule(2000);
        return;
      }

      pollInFlightRef.current = true;
      let terminal = false;
      try {
        const res = await fetch(`/api/readings/${targetCastingId}/deep`);
        if (runId !== pollRunRef.current) return;
        if (res.status === 401) {
          terminal = true;
          stopPolling();
          window.location.assign(zh
            ? "/zh/signin?callbackURL=" + encodeURIComponent(currentBrowserReturnPath())
            : buildResultSigninHref(currentBrowserReturnPath()));
          return;
        }
        if (res.status === 404) {
          terminal = true;
          setDeepStatus("failed");
          setActionError(zh
            ? "未找到该条解读记录，请返回「我的解读」确认。"
            : "This reading could not be found. Please check My Readings.");
          return;
        }
        if (!res.ok) {
          transientFailures += 1;
          if (transientFailures >= MAX_CONSECUTIVE_POLL_ERRORS) {
            terminal = true;
            setDeepStatus("failed");
            setActionError(zh
              ? "暂时无法获取生成进度，请刷新页面或稍后在「我的解读」中查看。"
              : "Unable to check reading progress right now. Please refresh or check My Readings later.");
          }
          return;
        }
        transientFailures = 0;
        const data = await res.json() as DeepReadingStatusPayload;
        if (runId !== pollRunRef.current) return;
        if (data.context) {
          setDeepContext(data.context);
        }
        if (data.status === "completed") {
          terminal = true;
          if (typeof data.availableCredits === "number" && Number.isInteger(data.availableCredits) && data.availableCredits >= 0) {
            setCredits(data.availableCredits);
          }
          if (data.viewModel) {
            setDeepViewModel(data.viewModel);
            setDeepStatus("completed");
          } else {
            setDeepStatus("failed");
            setActionError(zh ? "已保存的报告格式无效，请联系支持；不会显示未验证内容。" : "The saved report format is invalid. Contact support; unverified content cannot be displayed.");
          }
          if (reservedCreditCastingRef.current === targetCastingId) {
            reservedCreditCastingRef.current = null;
          }
        } else if (data.status === "not_started") {
          terminal = true;
          setDeepStatus("idle");
          setActionError(zh
            ? "当前没有进行中的深度解读任务，你可以重新发起生成。"
            : "No active deep reading generation was found. You can start it again.");
        } else if (data.status === "failed" || data.status === "timed_out") {
          terminal = true;
          const creditReconciliation = getTerminalCreditReconciliation(
            data.status,
            data.availableCredits,
            reservedCreditCastingRef.current,
            targetCastingId,
          );
          if (creditReconciliation.authoritativeCredits !== null) {
            setCredits(creditReconciliation.authoritativeCredits);
          }
          if (creditReconciliation.clearReservationRef) {
            reservedCreditCastingRef.current = null;
          }
          setDeepStatus("failed");
          setActionError(zh
            ? "解读未能完成，已释放本次预留次数；重试会沿用锁定的问题与卦象。"
            : "The reading did not finish. Your reserved credit has been released; retrying uses the same locked question and cast.");
        }
      } catch {
        transientFailures += 1;
        if (transientFailures >= MAX_CONSECUTIVE_POLL_ERRORS) {
          terminal = true;
          setDeepStatus("failed");
          setActionError(zh
            ? "网络连接连续失败，已停止自动检查。请刷新页面或稍后在「我的解读」中查看。"
            : "Connection failed repeatedly. Refresh the page or check My Readings later.");
        }
      } finally {
        pollInFlightRef.current = false;
        if (!terminal && runId === pollRunRef.current) {
          schedule(Math.min(2000 * (2 ** transientFailures), 8000));
        }
      }
    };

    schedule(2000);
  }, [stopPolling, zh]);

  useEffect(() => stopPolling, [stopPolling]);

  // 1. 初始化起卦数据（服务端优先 -> 本地 sessionStorage 降级）
  useEffect(() => {
    if (initialState) return;
    // Server-owned six-line truth is already the initial React state. Do not
    // manufacture a hydration-only loading window before rendering it.
    if (
      initialCastingView?.owns
      && initialCastingView.lineValuesBottomUp
      && initialCastingView.lineValuesBottomUp.length === 6
    ) return;
    let active = true;

    async function init() {
      // Otherwise resolve the exact session identity: Pending[A] only, never the
      // latest stored reading, and never B when the request asked for A.
      const resolution = resolveReadingIdentity({
        sessionId: initialSessionId,
        serverReading: null,
        readPending: readPendingCompletedReading,
      });
      if (resolution.kind === "ready") {
        const completed = resolution.reading;
        if (active) {
          setCompletedReading(completed);
          setClientCastingId(completed.id);
          setState({kind: "ready", lineValues: [...completed.lineValuesBottomUp], question: completed.question, createdAt: completed.createdAt});
        }
        return;
      }
      if (active) setState({ kind: "empty" });
    }

    void init().catch((err) => {
      if (active) setState({ kind: "error", code: errorCode(err) });
    });

    return () => {
      active = false;
    };
  }, [initialCastingView, initialState, initialSessionId]);

  async function persistCurrentReading(showError: boolean): Promise<string | null> {
    if (castingId) {
      setPersistenceStatus("saved");
      return castingId;
    }
    if (state.kind !== "ready" || !clientCastingId) {
      setPersistenceStatus("error");
      if (showError) setActionError(t("Could not save this completed cast. The same six lines remain preserved for retry.", "无法保存这次已完成起卦；当前六爻会保持不变，可以重试。"));
      return null;
    }

    setPersistenceStatus("saving");
    if (showError) setActionError(null);

    try {
      const res = await fetch("/api/readings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(completedReading ? publicReadingSaveInput(completedReading) : {
          clientCastingId,
          lineValuesBottomUp: state.lineValues,
          question: state.question,
        }),
      });

      if (res.status === 401) {
        setPersistenceStatus("idle");
        window.location.assign(resultSigninHref());
        return null;
      }
      if (!res.ok) {
        await res.json().catch(() => ({}));
        setPersistenceStatus("error");
        if (showError) {
          setActionError(t("Could not save this reading. Please try again.", "保存本次起卦失败，请稍后重试。"));
        }
        return null;
      }

      const data = await res.json() as { castingId?: string };
      if (!data.castingId) {
        setPersistenceStatus("error");
        if (showError) setActionError(t("Could not save this reading. Please try again later.", "保存本次起卦失败，请稍后重试。"));
        return null;
      }

      setCastingId(data.castingId);
      setPersistenceStatus("saved");
      // The exact Pending[A] record is now durable as server A; drop only A.
      try {
        removePendingCompletedReading(completedReading?.id ?? data.castingId);
      } catch {
        // Durable save succeeded; stale pending cleanup is best effort.
      }
      const currentUrl = new URL(window.location.href);
      currentUrl.searchParams.set("session", data.castingId);
      window.history.replaceState(null, "", currentUrl.toString());
      return data.castingId;
    } catch {
      setPersistenceStatus("error");
      if (showError) setActionError(t("Network connection failed. Please try again.", "网络连接失败，请重试。"));
      return null;
    }
  }

  // 2. 登录返回后或已登录完成第六爻后，先幂等保存同一 completed cast；保存成功前绝不 reveal。
  useEffect(() => {
    if (!user || castingId || state.kind !== "ready" || !clientCastingId || persistenceStatus !== "idle") return;
    void persistCurrentReading(false);
    // persistCurrentReading intentionally follows the current render state; these are its save prerequisites.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, castingId, state, clientCastingId, persistenceStatus]);

  // Restore the paid result and the exact encrypted input snapshot for this account.
  useEffect(() => {
    const activeId = castingId;
    if (!activeId || !user || pageMode !== "deep") return;

    // SSR already supplied the verified completed report for this casting; skip redundant GET.
    if (
      ownedInitialCastingView?.castingId === activeId
      && ownedInitialCastingView.deepReadingViewModel
    ) {
      return;
    }

    // SSR detected an active generation job; resume polling immediately without flashing idle/credits.
    if (
      ownedInitialCastingView?.castingId === activeId
      && (ownedInitialCastingView.activeJobStatus === "queued" || ownedInitialCastingView.activeJobStatus === "running")
    ) {
      setDeepStatus("generating");
      startPolling(activeId);
      return;
    }

    let active = true;

    async function checkDeepStatus() {
      try {
        const res = await fetch(`/api/readings/${activeId}/deep`);
        if (!active) return;
        if (res.status === 401) {
          window.location.assign(resultSigninHref());
          return;
        }
        if (!res.ok) return;
        const data = await res.json() as DeepReadingStatusPayload;
        if (!active) return;
        if (data.context) {
          setDeepContext(data.context);
        }
        if (data.status === "completed" && data.viewModel) {
          setDeepViewModel(data.viewModel);
          setDeepStatus("completed");
        } else if (data.status === "completed") {
          setDeepStatus("failed");
          setActionError(t("The saved report format is invalid. Contact support.", "已保存的报告格式无效，请联系支持。"));
        } else if (data.status === "queued" || data.status === "running") {
          setDeepStatus("generating");
          if (activeId) startPolling(activeId);
        } else if (data.status === "failed" || data.status === "timed_out") {
          const creditReconciliation = getTerminalCreditReconciliation(
            data.status,
            data.availableCredits,
            reservedCreditCastingRef.current,
            activeId!,
          );
          if (creditReconciliation.authoritativeCredits !== null) {
            setCredits(creditReconciliation.authoritativeCredits);
          }
          if (creditReconciliation.clearReservationRef) {
            reservedCreditCastingRef.current = null;
          }
          setDeepStatus("failed");
        }
      } catch {
        if (active) setActionError(t("Could not load the saved reading status. Reload before retrying.", "无法读取已保存状态，请刷新后再重试。"));
      }
    }

    void checkDeepStatus();

    return () => {
      active = false;
    };
  // Restore once per casting; polling owns subsequent status changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [castingId, startPolling, user, pageMode]);

  async function handleUnlockDeepReading() {
    if (state.kind !== "ready") return;
    if (unlockInFlightRef.current || deepStatus === "generating") return;
    setActionError(null);
    if (deepRiskBlocked) return;

    if (!state.question?.trim()) {
      setActionError(t("This cast has no core question. Start a new reading and enter one before the first cast.", "这次起卦没有绑定核心问题。请重新起卦，并在第一次起爻前填写问题。"));
      return;
    }

    unlockInFlightRef.current = true;
    setSubmittingDeep(true);

    try {
      const activeCastingId = await persistCurrentReading(true);
      if (!activeCastingId) return;

      setDeepStatus("generating");

      const res = await fetch(`/api/readings/${activeCastingId}/deep`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale }),
      });

      if (res.status === 402) {
        setCredits(0);
        setDeepStatus("idle");
        setActionError(t("You have no available reading credits. Choose a pack to continue.", "当前没有可用解读次数，请先选择次数包。"));
        return;
      }

      if (res.status === 401) {
        setDeepStatus("idle");
        window.location.assign(resultSigninHref());
        return;
      }

      if (!res.ok) {
        const error = await res.json().catch(() => ({})) as { error?: string };
        setDeepStatus(error.error === "RISK_PROHIBITED" || error.error === "RISK_NEEDS_CLARIFICATION" ? "idle" : "failed");
        const message = error.error === "RISK_NEEDS_CLARIFICATION"
          ? t("This cast's locked question needs more clarity before Deep Reading can run. Start a new reading with a more specific question. No credit was reserved.", "本次起卦锁定的问题还不够明确，无法继续深度解读。由于已锁定问题不可修改，请重新起卦并把问题表述得更具体；本次未预留次数。")
          : error.error === "RISK_PROHIBITED"
            ? t("This question needs qualified professional support, so generation was blocked and no credit was reserved.", "这个问题需要合格专业人士支持，因此系统已阻止生成，未预留次数。")
            : t("The request could not start. Check the saved status before retrying.", "暂时无法发起请求；重试前请先检查已保存状态。");
        setActionError(message);
        return;
      }

      const data = await res.json() as DeepReadingStatusPayload & {
        creditReservationCreated?: boolean;
      };

      if (data.context) {
        setDeepContext(data.context);
      }
      if (data.creditReservationCreated) {
        reservedCreditCastingRef.current = activeCastingId;
      }
      if (data.status === "completed" && data.viewModel) {
        setDeepViewModel(data.viewModel);
        setDeepStatus("completed");
        reservedCreditCastingRef.current = null;
      } else if (data.status === "completed") {
        setDeepStatus("failed");
        setActionError(t("The saved report format is invalid. Contact support.", "已保存的报告格式无效，请联系支持。"));
      } else if (data.status === "timed_out") {
        const creditReconciliation = getTerminalCreditReconciliation(
          data.status,
          data.availableCredits,
          reservedCreditCastingRef.current,
          activeCastingId,
        );
        if (creditReconciliation.authoritativeCredits !== null) {
          setCredits(creditReconciliation.authoritativeCredits);
        }
        if (creditReconciliation.clearReservationRef) {
          reservedCreditCastingRef.current = null;
        }
        setDeepStatus("failed");
        setActionError(t("The previous generation timed out and its reserved credit was released. You may retry.", "上一次生成已超时，预留次数已释放；你可以重试。"));
      } else {
        startPolling(activeCastingId);
      }
    } catch {
      setDeepStatus("idle");
      setActionError(t("The network request was interrupted. Check the saved status before retrying to avoid duplicate work.", "网络请求中断。请先检查已保存状态，再重试以避免重复任务。"));
    } finally {
      unlockInFlightRef.current = false;
      setSubmittingDeep(false);
    }
  }

  async function handleOpenPricing() {
    setActionError(null);
    if (deepRiskBlocked) return;
    const activeCastingId = await persistCurrentReading(true);
    if (!activeCastingId) return;

    const currentUrl = new URL(window.location.href);
    currentUrl.searchParams.set("session", activeCastingId);
    const returnPath = `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`;
    window.location.assign(pricingHref(returnPath));
  }

  function startNewReading() {
    try {
      const nextHref = clearCompletedReadingForRestart(resultReading?.method ?? "three-coin", zh, resultReading?.id);
      setClearError(null);
      window.location.assign(nextHref);
    } catch (error: unknown) {
      setClearError(errorCode(error));
    }
  }

  if (state.kind === "loading") {
    const choice = <ResultChoiceView locale={locale} />;
    return (
      <RitualRevealTransition stage="gate">
        {pageMode === "deep" ? (
          <div data-realm="chamber" className="ritual-result-scene" data-result-choice-pending-shell>
            <div className="ritual-room" aria-hidden="true" />
            {choice}
          </div>
        ) : choice}
      </RitualRevealTransition>
    );
  }

  if (state.kind === "empty") {
    return (
      <div className={`${styles.page} mx-auto w-full max-w-[1180px] px-4 sm:px-6`}>
        <section className={styles.emptyState} aria-labelledby="empty-reading-title">
          <p className="mystic-kicker">{t("Reading", "解卦")}</p>
          <h1 id="empty-reading-title" className="mt-3 font-display text-4xl font-normal tracking-[-0.04em] text-white sm:text-5xl">
            {t("No completed reading found", "没有找到已完成的起卦")}
          </h1>
          <p className="mx-auto mt-5 max-w-xl text-sm leading-7 text-[var(--ink-2)] sm:text-base">
            {t("Complete a casting method before opening its saved result.", "请先完成一种起卦方式，再打开已完成的解卦结果。")}
          </p>
          <Link href={zh ? "/zh" : "/"} className={`${styles.newReadingButton} mt-7`}>
            {t("Start a New Reading", "重新起一卦")}
          </Link>
        </section>
      </div>
    );
  }

  if (state.kind === "error") {
    return (
      <div className={`${styles.page} mx-auto w-full max-w-[1180px] px-4 sm:px-6`}>
        <section className={styles.emptyState} aria-labelledby="reading-error-title">
          <p className="mystic-kicker">{t("Reading unavailable", "起卦结果暂时不可用")}</p>
          <h1 id="reading-error-title" className="mt-3 font-display text-4xl font-normal tracking-[-0.04em] text-white sm:text-5xl">
            {t("The sealed reading could not be interpreted", "无法恢复这次已落定的起卦结果")}
          </h1>
          <p className="mx-auto mt-5 max-w-xl text-sm leading-7 text-[var(--ink-2)]">
            {zh ? "请返回起卦入口重新检查本次起卦。" : <>Error: <code className="font-mono text-[var(--cyan)]">{state.code}</code></>}
          </p>
          <Link href={zh ? "/zh" : "/"} className={`${styles.newReadingButton} mt-7`}>
            {t("Return to Reading Methods", "返回起卦入口")}
          </Link>
        </section>
      </div>
    );
  }

  const prefix = zh ? "/zh" : "";
  const intentCastId = resultReading?.id ?? clientCastingId ?? castingId ?? initialSessionId ?? "";
  const freeIntentPath = `${prefix}/readings/result?session=${encodeURIComponent(intentCastId)}`;
  const deepIntentPath = `${prefix}/readings/deep?session=${encodeURIComponent(intentCastId)}`;
  const deepIntentAllowed = pageMode === "deep";
  const signinHref = resultSigninHref(deepIntentAllowed ? deepIntentPath : freeIntentPath);
  const alternateSigninHref = resultSigninHref(deepIntentAllowed ? freeIntentPath : deepIntentPath);
  const resultDictionary = zh ? ZH_HANS_UI_DICTIONARY : EN_UI_DICTIONARY;

  if (!revealAllowed) {
    const continuationState = resultRevealGate === "auth-required"
      ? "auth-required"
      : resultRevealGate === "save-error"
        ? "save-error"
        : "saving";
    const choice = <ResultChoiceView
      reading={resultReading!}
      locale={locale}
      continuation={{
        intent: pageMode,
        state: continuationState,
        signinHref,
        alternateSigninHref,
        message: continuationState === "save-error"
          ? actionError ?? t(
              "Saving failed. The same completed cast is still preserved and has not been revealed.",
              "保存失败。同一份已完成起卦仍然保留，结果尚未揭示。",
            )
          : undefined,
        onRetry: continuationState === "save-error" ? () => { void persistCurrentReading(true); } : undefined,
      }}
    />;
    return (
      <RitualRevealTransition stage="gate">
        {pageMode === "deep" ? (
          <div data-realm="chamber" className="ritual-result-scene" data-result-choice-pending-shell>
            <div className="ritual-room" aria-hidden="true" />
            {choice}
          </div>
        ) : choice}
      </RitualRevealTransition>
    );
  }

  if (pageMode === "free" && (waitingForFreeContent || freeContentLoadFailed)) {
    return (
      <RitualRevealTransition stage="gate">
        <ResultChoiceView
          reading={resultReading!}
          locale={locale}
          continuation={{
            intent: "free",
            state: freeContentLoadFailed ? "content-error" : "preparing",
            onRetry: freeContentLoadFailed ? retryFreeContentPreparation : undefined,
          }}
        />
      </RitualRevealTransition>
    );
  }

  const freeHref = `${prefix}/readings/result?session=${encodeURIComponent(intentCastId)}`;
  const deepHref = `${prefix}/readings/deep?session=${encodeURIComponent(intentCastId)}`;
  const deepQuestion = deepContext?.question
    ?? (state.kind === "ready" ? state.question : undefined)
    ?? initialCastingView?.context
    ?? "";
  const deepCreatedAt = initialCastingView?.createdAt
    ?? (state.kind === "ready" ? state.createdAt : undefined)
    ?? deepContext?.createdAt;

  const deepBody = deepStatus === "completed" && deepViewModel ? (
    <AiDeepReadingResult
      model={deepViewModel}
      question={deepQuestion}
      createdAt={deepCreatedAt}
      locale={locale}
      freeHref={freeHref}
    />
  ) : (
    <AiDeepReadingState
      question={deepQuestion}
      createdAt={deepCreatedAt}
      locale={locale}
      freeHref={freeHref}
    >
      {deepStatus === "generating" ? <div role="status" aria-live="polite" data-deep-reading-state="generating" className="flex flex-col items-center gap-3 py-2 text-center">
        <LoaderCircle className="h-6 w-6 animate-spin text-[var(--gold,#ebb255)]" aria-hidden="true" />
        <p>{t("Reading your locked question and this cast…", "正在解读你锁定的问题与本次卦象…")}</p>
        <p className="text-sm opacity-80">
          {t("You can stay on this page while it finishes, or check back later in My Readings.", "你可以留在此页等待，或稍后在「我的解读」中查看。")}
        </p>
      </div> : deepRiskBlocked ? <div role="status" data-deep-reading-blocked="risk">{deepRiskMessage}</div>
      : !deepQuestion.trim() ? <p data-deep-reading-blocked="missing-question">{t("This historical cast has no locked question. Start a new cast with a question to use Deep Reading.", "这次历史起卦没有锁定的问题。如需深度解读，请带着问题重新起卦。")}</p>
      : credits <= 0 ? <DeepReadingNeedCredits
        locale={locale}
        balance={credits}
        method={resultReading!.method}
        primaryHexagram={resultReading!.primaryHexagram}
        changingLines={resultReading!.changingLines}
        relatingHexagram={resultReading!.relatingHexagram}
        onOpenPricing={handleOpenPricing}
      /> : <div>
        <button type="button" onClick={handleUnlockDeepReading} disabled={submittingDeep} className="mystic-button" data-start-deep-reading>{deepStatus === "failed" ? t("Retry this reading", "重试本次解读") : t("Get My Deep Reading", "获取我的深度解读")}</button>
        <p>{t(`${credits} credits available. One reserved per generation; released on failure.`, `可用 ${credits} 次；每次生成预留 1 次，失败释放。`)}</p>
      </div>}
      {actionError ? <p role="alert">{actionError}</p> : null}
    </AiDeepReadingState>
  );

  return (
    <RitualRevealTransition stage="result">
      {pageMode === "free" ? <PublicReadingResult
        reading={resultReading!}
        onNewReading={startNewReading}
        dictionary={resultDictionary}
        localizedContent={zh ? effectiveLocalizedContent : undefined}
        initialBundles={effectiveInterpretationBundles}
        title={t("Your Free Reading", "免费解卦")}
        deepReadingHref={deepHref}
        newReadingLabel={t("Start a New Reading", "重新起一卦")}
      /> : deepBody}

      <div className="mx-auto mt-6 flex w-full max-w-[1180px] justify-center px-4 sm:px-6">
        <Link href={prefix || "/"} prefetch={false} className="mystic-button-secondary" data-reading-exit>
          {t("Exit Reading", "退出解卦")}
        </Link>
      </div>

      {clearError ? (
        <div
          role="alert"
          data-three-coin-clear-error={clearError}
          className="fixed bottom-5 left-1/2 z-50 w-[min(92vw,620px)] -translate-x-1/2 rounded-2xl border border-[rgba(239,129,112,0.42)] bg-[rgba(23,14,25,0.96)] px-5 py-4 shadow-2xl"
        >
          <p className="text-sm font-semibold text-[var(--danger)]">
            {t("The sealed reading could not be cleared, so Quick I Ching kept this result open.", "无法清除已经落定的起卦，因此 Quick I Ching 保留了当前结果。")}
          </p>
          <p className="mt-2 text-sm leading-6 text-[var(--ink-2)]">
            {t("No new reading has started. You can retry the button after browser session storage becomes available.", "新的起卦尚未开始。浏览器会话存储恢复后，可以再次尝试重新起卦。")}
          </p>
          {!zh ? <p className="mt-2 font-mono text-xs text-[var(--ink-3)]">{clearError}</p> : null}
        </div>
      ) : null}
    </RitualRevealTransition>
  );
}
