import { join } from "node:path";
import type { GameEngine } from "@playhost/contract";
import { isDirectory, isFile, resolveCanonicalPath } from "../runtime";

const MV_CORE_SCRIPT = "js/rpg_core.js";
const MZ_CORE_SCRIPT = "js/rmmz_core.js";

export class InvalidGameFolderError extends Error {
  constructor(folderPath: string) {
    super(`Game folder does not exist or is not a directory: "${folderPath}"`);
    this.name = "InvalidGameFolderError";
  }
}

export class UnsupportedEngineError extends Error {
  constructor(folderPath: string) {
    super(`Folder is not a supported RPG Maker MV/MZ game: "${folderPath}"`);
    this.name = "UnsupportedEngineError";
  }
}

export interface DetectedGame {
  engine: GameEngine;
  folderPath: string;
  contentRootPath: string;
}

function hasRequiredStructure(
  contentRootPath: string,
  coreScriptRelPath: string,
): boolean {
  return (
    isFile(join(contentRootPath, "index.html")) &&
    isFile(join(contentRootPath, coreScriptRelPath)) &&
    isFile(join(contentRootPath, "data", "System.json"))
  );
}

/**
 * Detects whether a folder contains an extracted RPG Maker MV or MZ game (R0002-1, R0002-2).
 * Strictly read-only: never modifies the game folder (R0001-1).
 */
export function detectGameEngine(folderPath: string): DetectedGame {
  const canonicalFolder = resolveCanonicalPath(folderPath);
  if (!isDirectory(canonicalFolder)) {
    throw new InvalidGameFolderError(canonicalFolder);
  }

  // MZ always places its core script directly at the game root (no www/).
  if (hasRequiredStructure(canonicalFolder, MZ_CORE_SCRIPT)) {
    return {
      engine: "mz",
      folderPath: canonicalFolder,
      contentRootPath: canonicalFolder,
    };
  }

  // MV supports both www/-wrapped and flat layouts.
  const mvCandidates = [join(canonicalFolder, "www"), canonicalFolder];
  for (const contentRootPath of mvCandidates) {
    if (!isDirectory(contentRootPath)) {
      continue;
    }
    if (hasRequiredStructure(contentRootPath, MV_CORE_SCRIPT)) {
      return {
        engine: "mv",
        folderPath: canonicalFolder,
        contentRootPath,
      };
    }
  }

  throw new UnsupportedEngineError(canonicalFolder);
}
