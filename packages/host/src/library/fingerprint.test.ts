import { describe, expect, test } from "bun:test";
import {
  extractFingerprint,
  InvalidSystemJsonError,
  matchesFingerprint,
} from "./fingerprint";
import { generateGameId } from "./game-id";

describe("generateGameId (R0008-2)", () => {
  test("produces distinct, unpredictable URL-safe IDs", () => {
    const id1 = generateGameId();
    const id2 = generateGameId();
    expect(id1).toMatch(/^[A-Za-z0-9_-]{16,32}$/);
    expect(id2).toMatch(/^[A-Za-z0-9_-]{16,32}$/);
    expect(id1).not.toBe(id2);
  });
});

describe("extractFingerprint", () => {
  test("extracts ADR-0008 fields without exposing the raw encryption key", () => {
    const fp = extractFingerprint("mv", {
      gameTitle: "  Test RPG  ",
      versionId: 12345678,
      hasEncryptedImages: true,
      hasEncryptedAudio: false,
      encryptionKey: "deadbeefcafebabe",
    });

    expect(fp).toEqual({
      engine: "mv",
      gameTitle: "Test RPG",
      versionId: 12345678,
      hasEncryptedImages: true,
      hasEncryptedAudio: false,
      hasEncryptionKey: true,
    });
    expect(JSON.stringify(fp)).not.toContain("deadbeefcafebabe");
  });

  test("normalizes missing versionId and empty encryptionKey", () => {
    const fp = extractFingerprint("mz", {
      gameTitle: "Plain MZ",
      encryptionKey: "   ",
    });

    expect(fp).toEqual({
      engine: "mz",
      gameTitle: "Plain MZ",
      versionId: null,
      hasEncryptedImages: false,
      hasEncryptedAudio: false,
      hasEncryptionKey: false,
    });
  });

  test("rejects non-object System.json or missing gameTitle", () => {
    expect(() => extractFingerprint("mv", null)).toThrow(
      InvalidSystemJsonError,
    );
    expect(() => extractFingerprint("mv", "invalid")).toThrow(
      InvalidSystemJsonError,
    );
    expect(() => extractFingerprint("mv", { versionId: 1 })).toThrow(
      InvalidSystemJsonError,
    );
  });

  test("matchesFingerprint compares all 6 fingerprint fields", () => {
    const base = extractFingerprint("mv", {
      gameTitle: "Quest",
      versionId: 1,
      hasEncryptedImages: true,
      hasEncryptedAudio: false,
      encryptionKey: "abc",
    });
    const same = extractFingerprint("mv", {
      gameTitle: " Quest ",
      versionId: 1,
      hasEncryptedImages: true,
      hasEncryptedAudio: false,
      encryptionKey: "xyz",
    });
    const differentVersion = extractFingerprint("mv", {
      gameTitle: "Quest",
      versionId: 2,
      hasEncryptedImages: true,
      hasEncryptedAudio: false,
      encryptionKey: "abc",
    });
    const differentEngine = extractFingerprint("mz", {
      gameTitle: "Quest",
      versionId: 1,
      hasEncryptedImages: true,
      hasEncryptedAudio: false,
      encryptionKey: "abc",
    });

    expect(matchesFingerprint(base, same)).toBe(true);
    expect(matchesFingerprint(base, differentVersion)).toBe(false);
    expect(matchesFingerprint(base, differentEngine)).toBe(false);
  });
});
