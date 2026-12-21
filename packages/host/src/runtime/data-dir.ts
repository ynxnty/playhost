import { existsSync, lstatSync, readlinkSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import {
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
  win32,
} from "node:path";

export const PLAYHOST_DATA_DIR_ENV = "PLAYHOST_DATA_DIR";
export const WINDOWS_LOCAL_APPDATA_ENV = "LOCALAPPDATA";

/**
 * Returns the fixed production data directory for the host OS.
 * - Windows: %LOCALAPPDATA%\PlayHost (fallback: ~\AppData\Local\PlayHost)
 * - macOS: ~/Library/Application Support/PlayHost
 * Kept module-private so all callers go through `resolveDataDir` (R0010-2).
 */
function resolveProductionDataDir(options?: {
  platform?: NodeJS.Platform;
  env?: Record<string, string | undefined>;
  homeDir?: string;
}): string {
  const platform = options?.platform ?? process.platform;
  if (platform === "win32") {
    const localAppData = options?.env?.[WINDOWS_LOCAL_APPDATA_ENV]?.trim();
    if (localAppData && localAppData.length > 0) {
      return win32.join(localAppData, "PlayHost");
    }
    return win32.join(
      options?.homeDir ?? homedir(),
      "AppData",
      "Local",
      "PlayHost",
    );
  }
  return join(
    options?.homeDir ?? homedir(),
    "Library",
    "Application Support",
    "PlayHost",
  );
}

export function expandHomePath(inputPath: string, homeDir?: string): string {
  const home = homeDir ?? homedir();
  if (inputPath === "~") {
    return home;
  }
  if (inputPath.startsWith("~/") || inputPath.startsWith("~\\")) {
    return join(home, inputPath.slice(2));
  }
  return inputPath;
}

/**
 * Single seam for resolving the host data directory.
 * Precedence: explicit `overrideDir` -> `env[PLAYHOST_DATA_DIR_ENV]` -> production path.
 */
export function resolveDataDir(options?: {
  env?: Record<string, string | undefined>;
  overrideDir?: string;
  platform?: NodeJS.Platform;
  homeDir?: string;
}): string {
  if (options?.overrideDir !== undefined) {
    const trimmed = options.overrideDir.trim();
    if (trimmed.length === 0) {
      throw new Error("overrideDir must not be empty");
    }
    return resolve(expandHomePath(trimmed, options?.homeDir));
  }
  const envMap = options?.env ?? process.env;
  const rawEnv = envMap[PLAYHOST_DATA_DIR_ENV];
  if (rawEnv !== undefined) {
    const trimmed = rawEnv.trim();
    if (trimmed.length === 0) {
      throw new Error(`${PLAYHOST_DATA_DIR_ENV} must not be empty`);
    }
    return resolve(expandHomePath(trimmed, options?.homeDir));
  }
  return resolveProductionDataDir({
    platform: options?.platform,
    env: envMap,
    homeDir: options?.homeDir,
  });
}

export function resolveDefaultDropFolder(homeDir?: string): string {
  return join(homeDir ?? homedir(), "Games", "RPGMaker");
}

function tryReadDanglingSymlink(targetPath: string): string | null {
  try {
    const stat = lstatSync(targetPath);
    if (!stat.isSymbolicLink()) {
      return null;
    }
    const linkTarget = readlinkSync(targetPath);
    return resolve(dirname(targetPath), linkTarget);
  } catch {
    return null;
  }
}

function normalizePathForComparison(targetPath: string): string {
  let current = resolve(expandHomePath(targetPath));
  const missingSegments: string[] = [];
  const seenSymlinks = new Set<string>();

  while (!existsSync(current)) {
    const danglingTarget = tryReadDanglingSymlink(current);
    if (danglingTarget && !seenSymlinks.has(current)) {
      seenSymlinks.add(current);
      current = danglingTarget;
      continue;
    }
    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    const base = relative(parent, current);
    missingSegments.unshift(base);
    current = parent;
  }

  const baseReal = existsSync(current) ? realpathSync(current) : current;
  const normalized = resolve(baseReal, ...missingSegments);
  return process.platform === "darwin" || process.platform === "win32"
    ? normalized.toLowerCase()
    : normalized;
}

function isSameOrDescendant(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return (
    rel === "" ||
    (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
  );
}

export function isOverlappingPath(pathA: string, pathB: string): boolean {
  const normA = normalizePathForComparison(pathA);
  const normB = normalizePathForComparison(pathB);
  return isSameOrDescendant(normA, normB) || isSameOrDescendant(normB, normA);
}

const SAFE_GAME_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

export function assertSafeGameId(gameId: string): string {
  if (!SAFE_GAME_ID_PATTERN.test(gameId)) {
    throw new Error(`Invalid game ID: "${gameId}"`);
  }
  return gameId;
}

export function resolveLibraryFilePath(dataDir?: string): string {
  const base = resolveDataDir(
    dataDir !== undefined ? { overrideDir: dataDir } : undefined,
  );
  return join(base, "library.json");
}

/**
 * Resolves the save-data directory strictly from Game ID inside the data directory (R0001-2, R0008-1).
 */
export function resolveGameSavesDir(gameId: string, dataDir?: string): string {
  const base = resolveDataDir(
    dataDir !== undefined ? { overrideDir: dataDir } : undefined,
  );
  return join(base, "saves", assertSafeGameId(gameId));
}

/**
 * Resolves the per-game patch directory strictly from Game ID inside the data directory (R0001-2, R0008-1).
 */
export function resolveGamePatchDir(gameId: string, dataDir?: string): string {
  const base = resolveDataDir(
    dataDir !== undefined ? { overrideDir: dataDir } : undefined,
  );
  return join(base, "patches", assertSafeGameId(gameId));
}
