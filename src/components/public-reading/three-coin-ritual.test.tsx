import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import EnglishMethodPage from "@/app/(default)/methods/three-coin/page";
import ChineseMethodPage from "@/app/(localized)/zh/methods/three-coin/page";
import {
  ThreeCoinRitual,
  discardUnresumedThreeCoinSession,
  threeCoinExperienceStageForSession,
  useThreeCoinRitualContext,
} from "./three-coin-ritual";
import { PENDING_COMPLETED_READING_KEY_PREFIX } from "@/lib/pending-completed-reading";
import { patchThreeCoinQuestionSession, readThreeCoinSession, THREE_COIN_SESSION_STORAGE_KEY } from "@/lib/three-coin-session";
import {
  clearLiveFlowRegistration,
  getLiveFlowRegistration,
  registerLiveFlow,
} from "@/lib/reading-resume";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

const originalWindow = globalThis.window;

function installSessionStorage(
  initialMap: Record<string, string> = {},
  initialLocalMap: Record<string, string> = {},
) {
  const values = new Map<string, string>(Object.entries(initialMap));
  const localValues = new Map<string, string>(Object.entries(initialLocalMap));
  const makeStore = (map: Map<string, string>) => ({
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => map.set(key, value),
    removeItem: (key: string) => map.delete(key),
    clear: () => map.clear(),
    key: (index: number) => [...map.keys()][index] ?? null,
    get length() { return map.size; },
  } as Storage);
  const sessionStorage = makeStore(values);
  const localStorage = makeStore(localValues);
  (globalThis as any).window = { sessionStorage, localStorage };
  return sessionStorage;
}

afterEach(() => {
  clearLiveFlowRegistration();
  (globalThis as any).window = originalWindow;
});
function renderMethodPage(element: React.ReactNode): string {
  const classicGlobal = globalThis as typeof globalThis & { React?: typeof React };
  const previousReact = classicGlobal.React;
  classicGlobal.React = React;
  try { return renderToStaticMarkup(element); }
  finally {
    if (previousReact) classicGlobal.React = previousReact;
    else Reflect.deleteProperty(classicGlobal, "React");
  }
}

describe("C8 — Three Coin method page is SEO detail only", () => {
  it.each([
    ["EN", EnglishMethodPage, "/"],
    ["ZH", ChineseMethodPage, "/zh"],
  ] as const)("keeps a single H1, no ritual, and a canonical CTA on the %s method page", (_locale, Page, href) => {
    const html = renderMethodPage(<Page />);
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    expect(html).not.toContain("data-three-coin-ritual");
    expect(html).not.toContain("data-three-coin-presentation");
    expect(html).not.toContain("data-home-stage");
    expect(html).toContain("data-three-coin-method-detail-cta");
    const cta = /<a\b[^>]*data-three-coin-cta[^>]*>/u.exec(html)?.[0] ?? "";
    expect(cta).toContain(`href="${href}"`);
  });
});

describe("ThreeCoinRitual entry authority", () => {
  it("maps a resumed session to the single landing / confirmation / ritual flow", () => {
    expect(threeCoinExperienceStageForSession()).toBe("landing");
    expect(threeCoinExperienceStageForSession({ started: true, question: "Should I take this role?" })).toBe("question-confirm");
    expect(threeCoinExperienceStageForSession({
      started: true,
      question: "Should I take this role?",
      coreQuestionFrozenAtCast: true,
    })).toBe("ritual");
  });

  it("clears the active Three Coin registration when restartQuestion returns to landing", () => {
    const id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const question = "Should I accept the new role?";
    const storage = installSessionStorage({
      [THREE_COIN_SESSION_STORAGE_KEY]: JSON.stringify({
        schemaVersion: 1,
        id,
        createdAt: new Date().toISOString(),
        started: true,
        question,
        coreQuestionFrozenAtCast: false,
      }),
    });
    registerLiveFlow({ method: "three-coin", readingId: id, locale: "en" });

    let exposedContext: ReturnType<typeof useThreeCoinRitualContext> | undefined;
    function Capture() {
      exposedContext = useThreeCoinRitualContext();
      return null;
    }

    renderToStaticMarkup(
      <ThreeCoinRitual>
        <Capture />
      </ThreeCoinRitual>,
    );

    expect(getLiveFlowRegistration()).toMatchObject({
      method: "three-coin",
      readingId: id,
      locale: "en",
      active: true,
    });

    exposedContext?.restartQuestion();

    expect(storage.getItem(THREE_COIN_SESSION_STORAGE_KEY)).toBeNull();
    expect(getLiveFlowRegistration()).toBeNull();
  });

  it("renders the normal landing entry instead of restoring a saved stage", () => {
    const html = renderToStaticMarkup(
      <ThreeCoinRitual>
        <div data-formal-casting-ui>Casting UI</div>
      </ThreeCoinRitual>,
    );
    expect(html).toContain('data-three-coin-ritual="true"');
    expect(html).toContain('data-experience-stage="landing"');
    expect(html).not.toContain("data-ritual-question-context");
    expect(html).toContain("Start Divination");
    expect(html).toContain("Skip — free reading only");
    expect(html).not.toContain("You have an unfinished cast.");
    expect(html).not.toContain("data-reading-resume");
    expect(html).not.toContain("data-reading-resume-action");
  });

  it("clears an unresumed sealed session and pending record before starting a fresh reading", () => {
    const sealedId = "sealed-reading-id";
    const pendingKey = PENDING_COMPLETED_READING_KEY_PREFIX + sealedId;
    const storage = installSessionStorage(
      {
        [THREE_COIN_SESSION_STORAGE_KEY]: JSON.stringify({
          schemaVersion: 1,
          id: sealedId,
          createdAt: "2026-01-01T00:00:00.000Z",
          started: true,
          question: "Old sealed question",
          coreQuestionAtCast: "Old sealed question",
          coreQuestionFrozenAtCast: true,
          data: {
            steps: Array.from({ length: 6 }, (_, lineIndex) => ({
              lineIndex,
              coinFaces: ["yang", "yang", "yin"],
              lineValue: 8,
              algorithmVersion: "three-coin-v1",
            })),
          },
        }),
      },
      { [pendingKey]: '{"schemaVersion":1}' },
    );
    registerLiveFlow({ method: "three-coin", readingId: sealedId, locale: "en" });

    const discarded = discardUnresumedThreeCoinSession(
      { kind: "sealed", method: "three-coin", readingId: sealedId },
      false,
      false,
    );

    expect(discarded).toBe(true);
    expect(storage.getItem(THREE_COIN_SESSION_STORAGE_KEY)).toBeNull();
    expect((globalThis as any).window.localStorage.getItem(pendingKey)).toBeNull();
    expect(getLiveFlowRegistration()).toBeNull();

    expect(patchThreeCoinQuestionSession({ started: true, question: "Fresh question" })).toBe(true);
    const nextSession = readThreeCoinSession();
    expect(nextSession?.id).not.toBe(sealedId);
    expect(nextSession?.question).toBe("Fresh question");
    expect(nextSession?.data).toBeUndefined();
  });

  it("renders confirmation without the retired generic Three-Coin presentation", () => {
    const html = renderToStaticMarkup(
      <ThreeCoinRitual>
        <div data-formal-casting-ui>Casting UI</div>
      </ThreeCoinRitual>,
    );
    expect(html).not.toContain("Cast six lines, bottom to top");
    expect(html).not.toContain("mystic-card");
  });
});
