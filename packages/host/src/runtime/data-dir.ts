import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

export const PLAYHOST_DATA_DIR_ENV = "PLAYHOST_DATA_DIR";

/**
 * Returns the fixed production data directory on macOS.
 * Tests must never call this directly (R0010-2); use `resolveDataDir` with an override instead.
 */
export function resolveProductionDataDir(homeDir?: string): string {
  return join(
    homeDir ?? homedir(),
    "Library",
    "Application Support",
    "PlayHost",
  );
}

/**
 * Single seam for resolving the host data directory.
 * Precedence: explicit `overrideDir` -> `env[PLAYHOST_DATA_DIR_ENV]` -> production path.
 */
export function resolveDataDir(options?: {
  env?: Record<string, string | undefined>;
  overrideDir?: string;
}): string {
  const override = options?.overrideDir?.trim();
  if (override) {
    return resolve(override);
  }
  const envMap = options?.env ?? process.env;
  const fromEnv = envMap[PLAYHOST_DATA_DIR_ENV]?.trim();
  if (fromEnv) {
    return resolve(fromEnv);
  }
  return resolveProductionDataDir();
}

export function resolveDefaultDropFolder(homeDir?: string): string {
  return join(homeDir ?? homedir(), "Games", "RPGMaker");
}

function normalizePathForComparison(targetPath: string): string {
  let current = resolve(targetPath);
  const missingSegments: string[] = [];

  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    const base = relative(parent, current);
    missingSegments.unshift(base);
    current = parent;
  }

  const baseReal = existsSync(current) ? realpathSync(current) : current;
  return resolve(baseReal, ...missingSegments);
}

export function isOverlappingPath(pathA: string, pathB: string): boolean {
  const normA = normalizePathForComparison(pathA);
  const normB = normalizePathForComparison(pathB);
  if (normA === normB) {
    return true;
  }
  const relAtoB = relative(normA, normB);
  if (relAtoB !== "" && !relAtoB.startsWith("..") && !isAbsolute(relAtoB)) {
    return true;
  }
  const relBtoA = relative(normB, normA);
  if (relBtoA !== "" && !relBtoA.startsWith("..") && !isAbsolute(relBtoA)) {
    return true;
  }
  return false;
}
