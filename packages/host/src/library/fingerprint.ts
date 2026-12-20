import type { GameEngine, GameFingerprint } from "@playhost/contract";

export class InvalidSystemJsonError extends Error {
  constructor(message = "Invalid System.json") {
    super(message);
    this.name = "InvalidSystemJsonError";
  }
}

/**
 * Extracts a Fingerprint from System.json per ADR-0008.
 * Never includes the raw encryption key value.
 */
export function extractFingerprint(
  engine: GameEngine,
  systemJson: unknown,
): GameFingerprint {
  if (
    !systemJson ||
    typeof systemJson !== "object" ||
    Array.isArray(systemJson)
  ) {
    throw new InvalidSystemJsonError("System.json must be a JSON object");
  }
  const data = systemJson as Record<string, unknown>;
  if (typeof data.gameTitle !== "string") {
    throw new InvalidSystemJsonError("System.json is missing string gameTitle");
  }

  const versionId =
    typeof data.versionId === "number" && Number.isFinite(data.versionId)
      ? data.versionId
      : null;
  const hasEncryptionKey =
    typeof data.encryptionKey === "string" &&
    data.encryptionKey.trim().length > 0;

  return {
    engine,
    gameTitle: data.gameTitle.trim(),
    versionId,
    hasEncryptedImages: Boolean(data.hasEncryptedImages),
    hasEncryptedAudio: Boolean(data.hasEncryptedAudio),
    hasEncryptionKey,
  };
}

export function matchesFingerprint(
  a: GameFingerprint,
  b: GameFingerprint,
): boolean {
  return (
    a.engine === b.engine &&
    a.gameTitle === b.gameTitle &&
    a.versionId === b.versionId &&
    a.hasEncryptedImages === b.hasEncryptedImages &&
    a.hasEncryptedAudio === b.hasEncryptedAudio &&
    a.hasEncryptionKey === b.hasEncryptionKey
  );
}
