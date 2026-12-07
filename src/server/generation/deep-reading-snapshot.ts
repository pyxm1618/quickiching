import { decryptJsonWithKeyMaterial, encryptJsonWithKeyMaterial } from "@/lib/crypto";
import { deepReadingContextSnapshotSchema, type DeepReadingContextSnapshot } from "@/domain/generation/deep-reading-contract";
import { HISTORICAL_MEI_HUA_METHOD, isHistoricalDeepReadingSnapshot, storedDeepReadingContextSnapshotSchema, type StoredDeepReadingContextSnapshot } from "@/domain/generation/deep-reading-history";

type VersionedKey = { version: string; material: string };

function parseKeys(raw: string | undefined): VersionedKey[] {
  if (!raw?.trim()) return [];
  return raw.split(",").map((entry) => {
    const match = /^([A-Za-z0-9][A-Za-z0-9._-]*):(.+)$/.exec(entry.trim());
    if (!match || !match[2].trim()) throw new Error("QUESTION_KEY_UNAVAILABLE");
    return { version: match[1], material: match[2].trim() };
  });
}

export type EncryptedDeepReadingSnapshot = {
  ciphertext: string;
  iv: string;
  authTag: string;
  encryptionKeyVersion: string;
};

export function encryptDeepReadingContextSnapshot(
  castingId: string,
  snapshot: DeepReadingContextSnapshot,
  env: Record<string, string | undefined> = process.env,
): EncryptedDeepReadingSnapshot {
  const activeKey = parseKeys(env.QUESTION_ENCRYPTION_KEYS)[0];
  if (!activeKey) throw new Error("QUESTION_KEY_UNAVAILABLE");

  const encrypted = encryptJsonWithKeyMaterial(
    snapshot,
    "deep-reading-context-snapshot",
    activeKey.version,
    activeKey.material,
    castingId,
  );
  return {
    ciphertext: encrypted.data,
    iv: encrypted.iv,
    authTag: encrypted.tag,
    encryptionKeyVersion: encrypted.v,
  };
}

export function decryptDeepReadingContextSnapshot(
  castingId: string,
  encrypted: EncryptedDeepReadingSnapshot,
  env: Record<string, string | undefined> = process.env,
): DeepReadingContextSnapshot {
  const parsed = deepReadingContextSnapshotSchema.safeParse(decryptStoredDeepReadingContextSnapshot(castingId, encrypted, env));
  if (!parsed.success) throw new Error("DEEP_READING_SNAPSHOT_INVALID");
  return parsed.data;
}

// Completed-result reads only. The generation decryptor above must still pass
// the active schema, even when a stored snapshot has a valid historical MAC.
export function decryptStoredDeepReadingContextSnapshot(
  castingId: string,
  encrypted: EncryptedDeepReadingSnapshot,
  env: Record<string, string | undefined> = process.env,
): StoredDeepReadingContextSnapshot {
  const key = parseKeys(env.QUESTION_ENCRYPTION_KEYS)
    .find((candidate) => candidate.version === encrypted.encryptionKeyVersion);
  if (!key) throw new Error("QUESTION_KEY_UNAVAILABLE");

  try {
    const value = decryptJsonWithKeyMaterial<unknown>(
      { v: encrypted.encryptionKeyVersion, iv: encrypted.iv, tag: encrypted.authTag, data: encrypted.ciphertext },
      "deep-reading-context-snapshot",
      key.material,
      castingId,
    );
    return storedDeepReadingContextSnapshotSchema.parse(value);
  } catch (error) {
    if (error instanceof Error && error.message === "QUESTION_KEY_UNAVAILABLE") throw error;
    throw new Error("DEEP_READING_SNAPSHOT_INVALID");
  }
}

export function assertHistoricalDeepReadingCastSnapshot(snapshot: StoredDeepReadingContextSnapshot, row: Record<string, any>): void {
  if (!isHistoricalDeepReadingSnapshot(snapshot)) {
    if (row.method === HISTORICAL_MEI_HUA_METHOD) throw new Error("DEEP_READING_CAST_SNAPSHOT_MISMATCH");
    return;
  }
  if (snapshot.castMethod !== row.method || snapshot.methodVersion !== row.algorithm_version
    || snapshot.facts.classicMappingVersion !== row.classic_mapping_version
    || snapshot.facts.primaryHexagramNumber !== Number(row.primary_hexagram_number)
    || snapshot.facts.relatingHexagramNumber !== (row.relating_hexagram_number == null ? null : Number(row.relating_hexagram_number))
    || JSON.stringify(snapshot.facts.lineValuesBottomUp) !== JSON.stringify(row.line_values)
    || JSON.stringify(snapshot.facts.movingLinePositions) !== JSON.stringify(row.moving_line_positions)
  ) throw new Error("DEEP_READING_CAST_SNAPSHOT_MISMATCH");
}
