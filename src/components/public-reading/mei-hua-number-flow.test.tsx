import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MEI_HUA_SESSION_STORAGE_KEY } from "@/lib/method-session-retirement";
import { MEI_HUA_NUMBER_TIME_INPUT_VERSION } from "@/domain/casting/mei-hua/number-time";
import { readPublicReadingSession } from "@/lib/public-reading-session";
import {
  clearLiveFlowRegistration,
  getLiveFlowRegistration,
  registerLiveFlow,
} from "@/lib/reading-resume";
import { saveMeiHuaFreshQuestionSession } from "./mei-hua-number-flow";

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

afterEach(() => {
  clearLiveFlowRegistration();
  (globalThis as unknown as { window: typeof originalWindow }).window = originalWindow;
});

describe("MeiHuaNumberFlow unresumed draft cleanup", () => {
  it("clears an unresumed draft session and creates a fresh reading identity for a new question", () => {
    const oldId = "mei-old-draft-id";
    installSessionStorage({
      [MEI_HUA_SESSION_STORAGE_KEY]: JSON.stringify({
        schemaVersion: 1,
        id: oldId,
        createdAt: "2026-01-01T00:00:00.000Z",
        started: true,
        question: "Old unfinished question",
        data: {
          mode: "number-time-draft",
          inputVersion: MEI_HUA_NUMBER_TIME_INPUT_VERSION,
          step: 3,
          number: 42,
        },
      }),
    });
    registerLiveFlow({ method: "mei-hua-yi-shu", readingId: oldId, locale: "zh-Hans" });

    const saved = saveMeiHuaFreshQuestionSession({
      storageKey: MEI_HUA_SESSION_STORAGE_KEY,
      question: "Brand new question",
      hasUnresumedPartial: true,
    });

    expect(saved).toBe(true);
    expect(getLiveFlowRegistration()).toBeNull();
    const session = readPublicReadingSession(MEI_HUA_SESSION_STORAGE_KEY, (value) => value);
    expect(session).not.toBeNull();
    expect(session?.id).not.toBe(oldId);
    expect(session?.question).toBe("Brand new question");
    expect(session?.coreQuestionFrozenAtCast).toBeUndefined();
    expect(session?.data).toBeUndefined();
  });

  it("resets resumeState to NO_READING_RESUME in submitQuestion after discarding an unresumed partial", () => {
    const source = readFileSync(new URL("./mei-hua-number-flow.tsx", import.meta.url), "utf8");
    const submitBody = /function submitQuestion\(\) \{[\s\S]*?\n  \}/u.exec(source)?.[0] ?? "";
    expect(submitBody).toContain('resumeState.kind === "partial" && !resumed');
    expect(submitBody).toContain("saveMeiHuaFreshQuestionSession");
    expect(submitBody).toContain("setResumeState(NO_READING_RESUME)");
  });
});
