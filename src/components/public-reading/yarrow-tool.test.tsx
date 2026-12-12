import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { YARROW_SESSION_STORAGE_KEY } from "@/lib/method-session-retirement";
import {
  patchPublicReadingSession,
  readPublicReadingSessionState,
  restartPublicReadingSession,
} from "@/lib/public-reading-session";
import { QuestionFirst, useQuestionFirstContext } from "./question-first";
import { YarrowTool } from "./yarrow-tool";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

const originalWindow = globalThis.window;

function installSessionStorage(initialMap: Record<string, string> = {}) {
  const values = new Map<string, string>(Object.entries(initialMap));
  const sessionStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
    clear: () => values.clear(),
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() { return values.size; },
  } as Storage;
  (globalThis as unknown as { window: { sessionStorage: Storage } }).window = { sessionStorage };
  return sessionStorage;
}

function renderWithClassicReact(element: React.ReactNode): string {
  const classicGlobal = globalThis as typeof globalThis & { React?: typeof React };
  const previousReact = classicGlobal.React;
  classicGlobal.React = React;
  try {
    return renderToStaticMarkup(element);
  } finally {
    if (previousReact) classicGlobal.React = previousReact;
    else Reflect.deleteProperty(classicGlobal, "React");
  }
}

afterEach(() => {
  (globalThis as unknown as { window: typeof originalWindow }).window = originalWindow;
});

describe("YarrowTool restart casting question unlock", () => {
  it("restarts the session without frozen cast lock while preserving the question", () => {
    installSessionStorage();
    patchPublicReadingSession(YARROW_SESSION_STORAGE_KEY, {
      started: true,
      question: "Should I pursue this project?",
      coreQuestionAtCast: "Should I pursue this project?",
      coreQuestionFrozenAtCast: true,
    });

    const restarted = restartPublicReadingSession(YARROW_SESSION_STORAGE_KEY);
    const state = readPublicReadingSessionState(YARROW_SESSION_STORAGE_KEY);

    expect(restarted.started).toBe(true);
    expect(restarted.question).toBe("Should I pursue this project?");
    expect(state.coreQuestionFrozenAtCast).toBe(false);
    expect(state.coreQuestionAtCast).toBeUndefined();
  });

  it("unfreezes QuestionFirst coreQuestionFrozenAtCast when YarrowTool resets casting", () => {
    const source = readFileSync(new URL("./yarrow-tool.tsx", import.meta.url), "utf8");
    const resetBody = /function reset\(preserveQuestion = false\) \{[\s\S]*?\n  \}/u.exec(source)?.[0] ?? "";
    expect(resetBody).toContain("restartPublicReadingSession(STORAGE_KEY)");
    expect(resetBody).toContain("questionContext?.unfreezeCoreQuestion()");

    let exposedContext: ReturnType<typeof useQuestionFirstContext>;
    function Capture() {
      exposedContext = useQuestionFirstContext();
      return null;
    }

    const html = renderWithClassicReact(
      <QuestionFirst
        storageKey={YARROW_SESSION_STORAGE_KEY}
        resumeMethod="yarrow-stalks"
        initialSession={{
          started: true,
          question: "Should I pursue this project?",
          coreQuestionAtCast: "Should I pursue this project?",
          coreQuestionFrozenAtCast: true,
        }}
      >
        <Capture />
        <YarrowTool />
      </QuestionFirst>,
    );

    expect(html).toContain("Restart casting");
    expect(typeof exposedContext?.unfreezeCoreQuestion).toBe("function");
  });
});
