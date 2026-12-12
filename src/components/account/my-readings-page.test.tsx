import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ user: vi.fn(), readings: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ getCurrentUser: mocks.user }));
vi.mock("@/server/loaders", () => ({ loadMyReadings: mocks.readings }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`NEXT_REDIRECT:${url}`); } }));
import { MyReadingsPage } from "./my-readings-page";
describe("My Readings page", () => {
  beforeEach(() => { mocks.user.mockResolvedValue({ id: "owner", email: "owner@example.com" }); });
  it("renders the approved cast summary from fields already loaded for each reading", async () => {
    mocks.readings.mockResolvedValue([
      {
        id: "first", question: "Should I change jobs?", createdAt: new Date("2026-10-28"), method: "three_coin",
        primaryHexagramNumber: 1, primaryName: "The Creative", lineValues: [7, 7, 9, 7, 7, 7],
        movingLinePositions: [3], relatingHexagramNumber: 10, relatingName: "Treading", hasReading: true,
      },
      {
        id: "second", question: null, createdAt: new Date("2026-10-27"), method: "three_coin",
        primaryHexagramNumber: 2, primaryName: "The Receptive", lineValues: [8, 8, 8, 8, 8, 8],
        movingLinePositions: [], relatingHexagramNumber: null, relatingName: null,
      },
    ]);
    const html = renderToStaticMarkup(await MyReadingsPage({}));
    expect(html).toContain("Should I change jobs?");
    expect(html).toContain("Untitled Reading");
    expect(html).toContain("Oct 28, 2026");
    expect(html).toContain("The Creative");
    expect(html).toContain("Lines 3");
    expect(html).toContain("Treading");
    expect(html).toContain("Three-Coin Method");
    expect(html.match(/<a /g)).toHaveLength(2);
    expect(html).toContain("/readings/deep?session=first");
    expect(html).toContain('data-deep-reading-badge="true"');
    expect(html).toContain("AI Deep Reading");
    expect(html).toContain("/readings/result?session=second");
    expect(html).not.toContain("/readings/three-coin/result");
    expect(html).not.toMatch(/Preview|Get Deep Reading|View Deep Reading/);
  });
  it("routes completed Chinese Deep Readings directly to /zh/readings/deep with the localized badge", async () => {
    mocks.readings.mockResolvedValue([
      {
        id: "zh-deep", question: "是否换工作？", createdAt: new Date("2026-10-28"), method: "three_coin",
        primaryHexagramNumber: 1, primaryName: "乾", lineValues: [7, 7, 9, 7, 7, 7],
        movingLinePositions: [3], relatingHexagramNumber: 10, relatingName: "履", hasReading: true,
      },
      {
        id: "zh-free", question: "仅免费起卦", createdAt: new Date("2026-10-27"), method: "three_coin",
        primaryHexagramNumber: 2, primaryName: "坤", lineValues: [8, 8, 8, 8, 8, 8],
        movingLinePositions: [], relatingHexagramNumber: null, relatingName: null, hasReading: false,
      },
    ]);
    const html = renderToStaticMarkup(await MyReadingsPage({ zh: true }));
    expect(html).toContain("/zh/readings/deep?session=zh-deep");
    expect(html).toContain("AI 深度解读");
    expect(html).toContain("/zh/readings/result?session=zh-free");
    expect(html.match(/data-deep-reading-badge="true"/g)).toHaveLength(1);
  });
  it("renders current Mei Hua and Manual history with user-facing method labels", async () => {
    mocks.readings.mockResolvedValue([
      {
        id: "mei-current", question: "Current method", createdAt: new Date("2026-10-29"), method: "mei_hua_number_time",
        primaryHexagramNumber: 1, primaryName: "The Creative", lineValues: [7, 7, 7, 7, 7, 9],
        movingLinePositions: [6], relatingHexagramNumber: 43, relatingName: "Breakthrough",
      },
      {
        id: "manual-current", question: "Manual method", createdAt: new Date("2026-10-28"), method: "manual",
        primaryHexagramNumber: 2, primaryName: "The Receptive", lineValues: [8, 8, 8, 8, 8, 6],
        movingLinePositions: [6], relatingHexagramNumber: 23, relatingName: "Splitting Apart",
      },
    ]);
    const html = renderToStaticMarkup(await MyReadingsPage({}));
    expect(html).toContain("Mei Hua Yi Shu");
    expect(html).toContain("Manual Cast");
    expect(html).not.toContain("mei_hua_number_time");
    expect(html).not.toContain('method="manual"');
    expect(html).toContain("/readings/result?session=mei-current");
    expect(html).toContain("/readings/result?session=manual-current");
  });
  it("uses Chinese routes without adding an empty-state CTA", async () => {
    mocks.readings.mockResolvedValue([]);
    const html = renderToStaticMarkup(await MyReadingsPage({ zh: true }));
    expect(html).toContain("我的解读"); expect(html).not.toContain("<a ");
  });
  it.each([false, true])("labels the evidenced historical method distinctly without disguising it as current Mei Hua (zh=%s)", async (zh) => {
    mocks.readings.mockResolvedValue([{ id: "historical-mei", question: "Should I change jobs?", createdAt: new Date("2026-10-31"), method: "mei_hua_current_time",
      primaryHexagramNumber: 2, primaryName: "The Receptive", lineValues: [8, 6, 8, 8, 8, 8], movingLinePositions: [2], relatingHexagramNumber: 7, relatingName: "The Army" }]);
    const html = renderToStaticMarkup(await MyReadingsPage({ zh }));
    expect(html).toContain(zh ? "梅花·当前时间（历史方法）" : "Mei Hua · Current Time (historical)");
    expect(html).not.toContain("Mei Hua Yi Shu");
    expect(html).not.toContain("mei_hua_number_time");
    expect(html).toContain(`${zh ? "/zh" : ""}/readings/result?session=historical-mei`);
  });
  it("requires the user's session before reading My Readings", async () => {
    mocks.user.mockResolvedValue(null); mocks.readings.mockClear();
    await expect(MyReadingsPage({})).rejects.toThrow("NEXT_REDIRECT:/signin?callbackURL=%2Fmy-readings"); expect(mocks.readings).not.toHaveBeenCalled();
  });
});
