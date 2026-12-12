import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: mocks.getCurrentUser,
}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`NEXT_REDIRECT:${url}`); } }));

import ChineseAccountPage from "./page";
import AccountPage from "@/app/(default)/account/page";

describe("legacy account route compatibility", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("opens My Account on the existing English home page when signed in", async () => {
    mocks.getCurrentUser.mockResolvedValue({ id: "owner", email: "owner@example.com" });
    await expect(AccountPage()).rejects.toThrow("NEXT_REDIRECT:/?account=open");
  });

  it("opens My Account on the existing Chinese home page when signed in", async () => {
    mocks.getCurrentUser.mockResolvedValue({ id: "owner", email: "owner@example.com" });
    await expect(ChineseAccountPage()).rejects.toThrow("NEXT_REDIRECT:/zh?account=open");
  });

  it("redirects signed-out English visitors to /signin with callbackURL=/account", async () => {
    mocks.getCurrentUser.mockResolvedValue(null);
    await expect(AccountPage()).rejects.toThrow("NEXT_REDIRECT:/signin?callbackURL=%2Faccount");
  });

  it("redirects signed-out Chinese visitors to /zh/signin with callbackURL=/zh/account", async () => {
    mocks.getCurrentUser.mockResolvedValue(null);
    await expect(ChineseAccountPage()).rejects.toThrow("NEXT_REDIRECT:/zh/signin?callbackURL=%2Fzh%2Faccount");
  });
});
