"use client";

import React from "react";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { PaymentReturnStatus, type VisiblePaymentReturnPhase } from "@/components/commercial/payment-return-status";
import {
  clearCheckoutReturnContextFromStorages,
  isCheckoutReturnContextFresh,
  readCheckoutReturnContextFromStorages,
  type CheckoutReturnContext,
} from "./checkout-return-context";
import { mapInternalPathLocale } from "@/navigation/locale-navigation";

export const CHECKOUT_CONFIRMATION_WINDOW_MS = 30_000;
const AUTO_REFRESH_INTERVAL_MS = 5_000;
type ReturnPhase = "inactive" | VisiblePaymentReturnPhase;

const PENDING_ORDER_STATUSES = new Set([
  "pending",
  "checkout_initializing",
  "checkout_created",
  "financial_review",
]);

function availableReturnStorages(): Array<Pick<Storage, "getItem" | "setItem" | "removeItem"> | null> {
  if (typeof window === "undefined") return [];
  const storages: Array<Pick<Storage, "getItem" | "setItem" | "removeItem"> | null> = [];
  try {
    if (window.sessionStorage) storages.push(window.sessionStorage);
  } catch {
    // Ignore restricted sessionStorage.
  }
  try {
    if (window.localStorage) storages.push(window.localStorage);
  } catch {
    // Ignore restricted localStorage.
  }
  return storages;
}

export function checkoutReadingReturnTarget(
  returnUrl: string,
  locale: "en" | "zh-Hans",
): string {
  return mapInternalPathLocale(returnUrl, locale);
}

export function resolveCheckoutReturnPhase(input: {
  orderId?: string;
  context: CheckoutReturnContext | null;
  credits: number;
  orderStatus?: string | null;
  lookupSettled?: boolean;
  lookupFailed?: boolean;
  elapsedMs?: number;
  nowMs?: number;
}): ReturnPhase {
  if (!input.orderId) return "inactive";

  if (input.orderStatus === "paid") {
    return "confirmed";
  }
  if (input.orderStatus && PENDING_ORDER_STATUSES.has(input.orderStatus)) {
    if ((input.elapsedMs ?? 0) >= CHECKOUT_CONFIRMATION_WINDOW_MS) return "delayed";
    return "checking";
  }
  if (input.lookupFailed) {
    if ((input.elapsedMs ?? 0) >= CHECKOUT_CONFIRMATION_WINDOW_MS) return "delayed";
    return "checking";
  }
  if (input.lookupSettled === false) {
    return "checking";
  }
  if (input.orderStatus === "refunded" || input.orderStatus === null) {
    return "inactive";
  }

  const matchingContext = input.context?.orderId === input.orderId ? input.context : null;
  if (!matchingContext || !isCheckoutReturnContextFresh(matchingContext, input.nowMs ?? Date.now())) {
    return "inactive";
  }
  if ((input.elapsedMs ?? 0) >= CHECKOUT_CONFIRMATION_WINDOW_MS) return "delayed";
  return "checking";
}

type OrderLookupResponse = {
  user?: unknown;
  orderStatus?: unknown;
  availableCredits?: unknown;
};

export function CheckoutReturnRecovery({
  credits,
  orderId,
  locale = "en",
}: {
  credits: number;
  orderId?: string;
  locale?: "en" | "zh-Hans";
}) {
  const router = useRouter();
  const startedAtRef = useRef(Date.now());
  const refreshedOnPaidRef = useRef(false);
  const [phase, setPhase] = useState<ReturnPhase>(orderId ? "checking" : "inactive");
  const [context, setContext] = useState<CheckoutReturnContext | null>(null);
  const [serverOrderStatus, setServerOrderStatus] = useState<string | null | undefined>(undefined);
  const [serverCredits, setServerCredits] = useState<number | null>(null);
  const [serverLookupSettled, setServerLookupSettled] = useState(false);
  const [serverLookupFailed, setServerLookupFailed] = useState(false);
  const [refreshPending, startRefreshTransition] = useTransition();
  const [tick, setTick] = useState(0);

  useEffect(() => {
    startedAtRef.current = Date.now();
    refreshedOnPaidRef.current = false;
    setServerOrderStatus(undefined);
    setServerCredits(null);
    setServerLookupSettled(false);
    setServerLookupFailed(false);
  }, [orderId]);

  useEffect(() => {
    if (!orderId) return;
    if (serverOrderStatus === "paid") return;
    if (typeof fetch !== "function") {
      setServerLookupFailed(true);
      setServerLookupSettled(true);
      return;
    }

    let cancelled = false;
    void fetch(`/api/user/me?orderId=${encodeURIComponent(orderId)}`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("ORDER_LOOKUP_FAILED");
        return await response.json().catch(() => null) as OrderLookupResponse | null;
      })
      .then((payload) => {
        if (cancelled) return;
        const unauthenticatedLookup = payload?.user === null && typeof payload?.orderStatus !== "string";
        const nextStatus = unauthenticatedLookup
          ? undefined
          : typeof payload?.orderStatus === "string"
            ? payload.orderStatus
            : null;
        if (typeof payload?.availableCredits === "number" && Number.isSafeInteger(payload.availableCredits) && payload.availableCredits >= 0) {
          setServerCredits(payload.availableCredits);
        }
        setServerLookupFailed(false);
        setServerOrderStatus(nextStatus);
        setServerLookupSettled(true);
        if (nextStatus === "paid" && !refreshedOnPaidRef.current) {
          refreshedOnPaidRef.current = true;
          startRefreshTransition(() => {
            router.refresh();
          });
        }
      })
      .catch(() => {
        if (cancelled) return;
        setServerLookupFailed(true);
        setServerLookupSettled(true);
      });

    return () => {
      cancelled = true;
    };
  }, [orderId, router, serverOrderStatus, tick]);

  const displayedCredits = serverCredits ?? credits;

  useEffect(() => {
    if (!orderId) {
      setPhase("inactive");
      setContext(null);
      return;
    }
    const nowMs = Date.now();
    const storages = availableReturnStorages();
    const matched = readCheckoutReturnContextFromStorages(storages, nowMs, orderId);
    setContext(matched);

    if (!serverLookupSettled) {
      setPhase("checking");
      return;
    }

    const elapsedMs = nowMs - startedAtRef.current;
    const nextPhase = resolveCheckoutReturnPhase({
      orderId,
      context: matched,
      credits: displayedCredits,
      orderStatus: serverOrderStatus,
      lookupSettled: serverLookupSettled,
      lookupFailed: serverLookupFailed,
      elapsedMs,
      nowMs,
    });

    if (nextPhase === "inactive") {
      setPhase("inactive");
      router.replace(locale === "zh-Hans" ? "/zh/pricing" : "/pricing");
      return;
    }

    setPhase(nextPhase);
    if (nextPhase !== "checking" || refreshPending) return;
    const timer = window.setTimeout(() => {
      startRefreshTransition(() => {
        router.refresh();
        setTick((value) => value + 1);
      });
    }, AUTO_REFRESH_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [displayedCredits, locale, orderId, refreshPending, router, serverLookupFailed, serverLookupSettled, serverOrderStatus, tick]);

  if (phase === "inactive") return null;

  const returnToReading = () => {
    if (!context?.returnUrl) return;
    const localizedReturnUrl = checkoutReadingReturnTarget(context.returnUrl, locale);
    clearCheckoutReturnContextFromStorages(availableReturnStorages());
    window.location.assign(localizedReturnUrl);
  };
  const clearAndStayOnPricing = () => clearCheckoutReturnContextFromStorages(availableReturnStorages());
  const checkAgain = () => {
    startedAtRef.current = Date.now();
    setPhase("checking");
    startRefreshTransition(() => {
      router.refresh();
      setTick((value) => value + 1);
    });
  };

  return <PaymentReturnStatus
    phase={phase}
    credits={displayedCredits}
    locale={locale}
    hasReadingReturn={Boolean(context?.returnUrl)}
    refreshPending={refreshPending}
    onCheckAgain={checkAgain}
    onReturnToReading={returnToReading}
    onFinishPricing={clearAndStayOnPricing}
  />;
}
