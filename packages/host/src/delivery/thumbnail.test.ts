import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decryptRpgMakerImage, resolveGameThumbnail } from "./thumbnail";

const SAMPLE_KEY_HEX = "00112233445566778899aabbccddeeff";
const HEADER = new Uint8Array([
  0x52, 0x50, 0x47, 0x4d, 0x56, 0x00, 0x00, 0x00, 0x00, 0x03, 0x01, 0x00, 0x00,
  0x00, 0x00, 0x00,
]);
const SAMPLE_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
]);

function encryptPng(png: Uint8Array, keyHex: string): Uint8Array {
  const out = new Uint8Array(HEADER.byteLength + png.byteLength);
  out.set(HEADER, 0);
  out.set(png, HEADER.byteLength);
  for (let i = 0; i < 16; i += 1) {
    const keyByte = Number.parseInt(keyHex.slice(i * 2, i * 2 + 2), 16);
    out[HEADER.byteLength + i] = (out[HEADER.byteLength + i] ?? 0) ^ keyByte;
  }
  return out;
}

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "playhost-thumb-"));
  tempDirs.push(dir);
  return realpathSync(dir);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("decryptRpgMakerImage", () => {
  test("decrypts valid MV/MZ encrypted PNG bytes in memory", () => {
    const encrypted = encryptPng(SAMPLE_PNG, SAMPLE_KEY_HEX);
    const decrypted = decryptRpgMakerImage(encrypted, SAMPLE_KEY_HEX);
    expect(decrypted).toEqual(SAMPLE_PNG);
  });

  test("returns null for bad header, wrong key, malformed key, or short input", () => {
    const encrypted = encryptPng(SAMPLE_PNG, SAMPLE_KEY_HEX);
    expect(
      decryptRpgMakerImage(encrypted.slice(0, 10), SAMPLE_KEY_HEX),
    ).toBeNull();
    const badHeader = encrypted.slice();
    badHeader[0] = 0x00;
    expect(decryptRpgMakerImage(badHeader, SAMPLE_KEY_HEX)).toBeNull();
    expect(
      decryptRpgMakerImage(encrypted, "ffeeddccbbaa99887766554433221100"),
    ).toBeNull();
    expect(decryptRpgMakerImage(encrypted, "not-a-hex-key")).toBeNull();
  });
});

describe("resolveGameThumbnail", () => {
  test("serves plain PNG title image when unencrypted", async () => {
    const root = makeTempDir();
    mkdirSync(join(root, "data"), { recursive: true });
    mkdirSync(join(root, "img", "titles1"), { recursive: true });
    writeFileSync(
      join(root, "data", "System.json"),
      JSON.stringify({ title1Name: "Castle", hasEncryptedImages: false }),
      "utf8",
    );
    writeFileSync(join(root, "img", "titles1", "Castle.png"), SAMPLE_PNG);

    const result = await resolveGameThumbnail(root);
    expect(result?.contentType).toBe("image/png");
    expect(result?.body).toEqual(SAMPLE_PNG);
  });

  test("decrypts encrypted MV (.rpgmvp) and MZ (.png_) title images without mutating disk", async () => {
    const encrypted = encryptPng(SAMPLE_PNG, SAMPLE_KEY_HEX);

    for (const ext of [".rpgmvp", ".png_"] as const) {
      const root = makeTempDir();
      mkdirSync(join(root, "data"), { recursive: true });
      mkdirSync(join(root, "img", "titles1"), { recursive: true });
      writeFileSync(
        join(root, "data", "System.json"),
        JSON.stringify({
          title1Name: "HeroTitle",
          hasEncryptedImages: true,
          encryptionKey: SAMPLE_KEY_HEX,
        }),
        "utf8",
      );
      const encPath = join(root, "img", "titles1", `HeroTitle${ext}`);
      writeFileSync(encPath, encrypted);

      const result = await resolveGameThumbnail(root);
      expect(result?.contentType).toBe("image/png");
      expect(result?.body).toEqual(SAMPLE_PNG);
      // Original encrypted file on disk must remain untouched.
      expect(Array.from(readFileSync(encPath))).toEqual(Array.from(encrypted));
    }
  });

  test("rejects traversal title1Name and falls back to icon/icon.png", async () => {
    const root = makeTempDir();
    mkdirSync(join(root, "data"), { recursive: true });
    mkdirSync(join(root, "icon"), { recursive: true });
    writeFileSync(
      join(root, "data", "System.json"),
      JSON.stringify({ title1Name: "../secret", hasEncryptedImages: false }),
      "utf8",
    );
    writeFileSync(join(root, "icon", "icon.png"), SAMPLE_PNG);

    const result = await resolveGameThumbnail(root);
    expect(result?.contentType).toBe("image/png");
    expect(result?.body).toEqual(SAMPLE_PNG);
  });

  test("returns null when neither title image nor icon exists", async () => {
    const root = makeTempDir();
    mkdirSync(join(root, "data"), { recursive: true });
    writeFileSync(
      join(root, "data", "System.json"),
      JSON.stringify({ title1Name: "", hasEncryptedImages: false }),
      "utf8",
    );
    expect(await resolveGameThumbnail(root)).toBeNull();
  });
});
