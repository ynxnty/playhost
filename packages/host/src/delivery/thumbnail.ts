import { readBinaryFile, readJsonFile, resolveContainedFile } from "../runtime";
import type { DeliveredAsset } from "./service";

const RPGMAKER_ENCRYPTED_HEADER = new Uint8Array([
  0x52, 0x50, 0x47, 0x4d, 0x56, 0x00, 0x00, 0x00, 0x00, 0x03, 0x01, 0x00, 0x00,
  0x00, 0x00, 0x00,
]);

const PNG_SIGNATURE = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

const HEADER_LENGTH = 16;

function startsWithBytes(data: Uint8Array, prefix: Uint8Array): boolean {
  if (data.byteLength < prefix.byteLength) {
    return false;
  }
  for (let i = 0; i < prefix.byteLength; i += 1) {
    if (data[i] !== prefix[i]) {
      return false;
    }
  }
  return true;
}

function parseEncryptionKey(hexKey: string): Uint8Array | null {
  const trimmed = hexKey.trim();
  if (!/^[0-9a-fA-F]{32}$/.test(trimmed)) {
    return null;
  }
  const bytes = new Uint8Array(HEADER_LENGTH);
  for (let i = 0; i < HEADER_LENGTH; i += 1) {
    bytes[i] = Number.parseInt(trimmed.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function isSafeAssetName(name: string): boolean {
  return (
    name.length > 0 &&
    !name.includes("/") &&
    !name.includes("\\") &&
    !name.includes("..") &&
    !name.includes("\0")
  );
}

/**
 * Decrypts an RPG Maker MV (.rpgmvp) or MZ (.png_) image in memory without touching disk.
 * Returns null if the header, encryption key, or resulting PNG signature is invalid.
 */
export function decryptRpgMakerImage(
  encryptedBytes: Uint8Array,
  encryptionKeyHex: string,
): Uint8Array | null {
  if (encryptedBytes.byteLength < HEADER_LENGTH * 2) {
    return null;
  }
  if (!startsWithBytes(encryptedBytes, RPGMAKER_ENCRYPTED_HEADER)) {
    return null;
  }
  const keyBytes = parseEncryptionKey(encryptionKeyHex);
  if (!keyBytes) {
    return null;
  }

  const decrypted = encryptedBytes.slice(HEADER_LENGTH);
  for (let i = 0; i < HEADER_LENGTH; i += 1) {
    decrypted[i] = (decrypted[i] ?? 0) ^ (keyBytes[i] ?? 0);
  }

  if (!startsWithBytes(decrypted, PNG_SIGNATURE)) {
    return null;
  }
  return decrypted;
}

async function readPngAsset(
  contentRootPath: string,
  subpath: string,
): Promise<Uint8Array | null> {
  const resolved = resolveContainedFile(contentRootPath, subpath);
  if (!resolved) {
    return null;
  }
  const bytes = await readBinaryFile(resolved);
  if (!bytes || !startsWithBytes(bytes, PNG_SIGNATURE)) {
    return null;
  }
  return bytes;
}

async function readEncryptedPngAsset(
  contentRootPath: string,
  subpath: string,
  encryptionKeyHex: string,
): Promise<Uint8Array | null> {
  const resolved = resolveContainedFile(contentRootPath, subpath);
  if (!resolved) {
    return null;
  }
  const bytes = await readBinaryFile(resolved);
  if (!bytes) {
    return null;
  }
  return decryptRpgMakerImage(bytes, encryptionKeyHex);
}

/**
 * Resolves a game's thumbnail from System.json title1Name (decrypting .rpgmvp / .png_
 * in memory when encrypted) and falls back to icon/icon.png if unavailable.
 */
export async function resolveGameThumbnail(
  contentRootPath: string,
): Promise<DeliveredAsset | null> {
  const systemJsonPath = resolveContainedFile(
    contentRootPath,
    "data/System.json",
  );
  if (systemJsonPath) {
    let systemJson: unknown = null;
    try {
      systemJson = await readJsonFile<unknown>(systemJsonPath);
    } catch {
      systemJson = null;
    }

    if (systemJson && typeof systemJson === "object") {
      const record = systemJson as Record<string, unknown>;
      const title1Name =
        typeof record.title1Name === "string" ? record.title1Name.trim() : "";
      const hasEncryptedImages = record.hasEncryptedImages === true;
      const encryptionKey =
        typeof record.encryptionKey === "string" ? record.encryptionKey : "";

      if (isSafeAssetName(title1Name)) {
        if (hasEncryptedImages && encryptionKey.length > 0) {
          for (const ext of [".rpgmvp", ".png_"] as const) {
            const decrypted = await readEncryptedPngAsset(
              contentRootPath,
              `img/titles1/${title1Name}${ext}`,
              encryptionKey,
            );
            if (decrypted) {
              return {
                body: decrypted,
                contentType: "image/png",
                cacheControl: "private, max-age=300",
              };
            }
          }
        }

        const plain = await readPngAsset(
          contentRootPath,
          `img/titles1/${title1Name}.png`,
        );
        if (plain) {
          return {
            body: plain,
            contentType: "image/png",
            cacheControl: "private, max-age=300",
          };
        }
      }
    }
  }

  const icon = await readPngAsset(contentRootPath, "icon/icon.png");
  if (icon) {
    return {
      body: icon,
      contentType: "image/png",
      cacheControl: "private, max-age=300",
    };
  }
  return null;
}
