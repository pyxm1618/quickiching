import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

const RETIRED_RUNTIME_MARKERS = [
  "legacyStorageKeys",
  "legacyEnvelope",
  "allowLegacyEnvelope",
  "legacyKeys",
  "quickiching:question:",
  "QUESTION_LOCKED",
  "LEGACY_DEEP_READING_READ_ONLY",
  "legacyReadOnly",
  "deep-reading-context-v1",
  "legacyDeepReadingReportSchema",
  "LEGACY_MEI_HUA_METHOD_VERSION",
  "LEGACY_MEI_HUA_READ_ONLY",
  "mei_hua_current_time",
  "legacyFingerprint",
] as const;

const RUNTIME_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".mjs", ".css"]);
const READ_ONLY_CONTRACT_MARKERS = new Set<string>(["deep-reading-context-v1", "mei_hua_current_time"]);
const READ_ONLY_CONTRACT_FILE = "src/domain/generation/deep-reading-history.ts";

async function sourceFiles(root: string): Promise<string[]> {
  const result: string[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const absolute = path.join(root, entry.name);
    if (entry.isDirectory()) {
      result.push(...await sourceFiles(absolute));
      continue;
    }
    if (!RUNTIME_EXTENSIONS.has(path.extname(entry.name))) continue;
    if (/\.(?:test|spec|integration\.test)\.[^.]+$/u.test(entry.name)) continue;
    result.push(absolute);
  }
  return result;
}

describe("post-PR81 runtime legacy decommission", () => {
  it("keeps retired compatibility out of runtime except the two evidenced stored-read contracts", async () => {
    const files = [
      ...await sourceFiles(path.join(process.cwd(), "src")),
      ...await sourceFiles(path.join(process.cwd(), "scripts")),
    ];
    const violations: string[] = [];

    for (const file of files) {
      const content = await readFile(file, "utf8");
      for (const marker of RETIRED_RUNTIME_MARKERS) {
        if (path.relative(process.cwd(), file) === READ_ONLY_CONTRACT_FILE && READ_ONLY_CONTRACT_MARKERS.has(marker)) continue;
        if (content.includes(marker)) violations.push(`${path.relative(process.cwd(), file)}: ${marker}`);
      }
    }

    expect(violations).toEqual([]);
  });

  it("keeps historical read schemas out of reservation and workflow generation paths", async () => {
    const service = await readFile(path.join(process.cwd(), "src/server/generation/deep-reading-service.ts"), "utf8");
    const requestPath = service.slice(service.indexOf("async requestDeepReading("), service.indexOf("async getDeepReadingStatus("));
    expect(requestPath).not.toContain("decryptStoredDeepReadingContextSnapshot");
    expect(requestPath).toContain("activeDeepReadingContextSnapshotSchema.parse");
    const steps = await readFile(path.join(process.cwd(), "src/server/workflows/deep-reading-steps.ts"), "utf8");
    expect(steps).not.toContain("deep-reading-history");
    expect(steps).not.toContain("decryptStoredDeepReadingContextSnapshot");
    const crypto = await readFile(path.join(process.cwd(), "src/server/generation/deep-reading-snapshot.ts"), "utf8");
    expect(crypto).toContain("deepReadingContextSnapshotSchema.safeParse(decryptStoredDeepReadingContextSnapshot");
  });

  it("keeps question_locks out of application runtime; migration history remains the only schema record", async () => {
    const files = await sourceFiles(path.join(process.cwd(), "src"));
    const violations: string[] = [];
    for (const file of files) {
      const content = await readFile(file, "utf8");
      if (content.includes("question_locks")) violations.push(path.relative(process.cwd(), file));
    }
    expect(violations).toEqual([]);
  });
});
