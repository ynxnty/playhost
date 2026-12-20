import { join } from "node:path";
import { SaveSlotSchema } from "@playhost/contract";
import {
  getFileMtimeIso,
  listFiles,
  readTextFile,
  resolveGameSavesDir,
  writeTextFile,
} from "../runtime";

const SAVE_FILE_SUFFIX = ".sav";

export class InvalidSaveSlotError extends Error {
  constructor(slot: string) {
    super(`Invalid save slot: "${slot}"`);
    this.name = "InvalidSaveSlotError";
  }
}

export class SaveGameNotFoundError extends Error {
  constructor(gameId: string) {
    super(`Game not found for save data: "${gameId}"`);
    this.name = "SaveGameNotFoundError";
  }
}

export interface SaveSlotRecord {
  slot: string;
  data: string;
  updatedAt: string;
}

export interface SaveWriteResult {
  slot: string;
  updatedAt: string;
}

export interface SavesService {
  listSlots: (gameId: string) => string[];
  loadSlot: (gameId: string, slot: string) => Promise<SaveSlotRecord | null>;
  saveSlot: (
    gameId: string,
    slot: string,
    data: string,
  ) => Promise<SaveWriteResult>;
}

function assertValidSlot(slot: string): string {
  const parsed = SaveSlotSchema.safeParse(slot);
  if (!parsed.success) {
    throw new InvalidSaveSlotError(slot);
  }
  return parsed.data;
}

/**
 * Creates the host save-data service (R0003-2, R0003-3, R0003-4, R0008-1).
 *
 * - Save paths are derived strictly from Game ID via `resolveGameSavesDir`.
 * - Writes use atomic temp+rename with last-writer-wins semantics (no locks).
 * - Exposes no delete/remove/clear operations.
 */
export function createSavesService(options: {
  dataDir: string;
  isKnownGame: (gameId: string) => boolean;
}): SavesService {
  const { dataDir, isKnownGame } = options;

  const resolveAuthorizedSavesDir = (gameId: string): string => {
    if (!isKnownGame(gameId)) {
      throw new SaveGameNotFoundError(gameId);
    }
    return resolveGameSavesDir(gameId, dataDir);
  };

  return {
    listSlots(gameId: string): string[] {
      const dir = resolveAuthorizedSavesDir(gameId);
      return listFiles(dir)
        .filter((name) => name.endsWith(SAVE_FILE_SUFFIX))
        .map((name) => name.slice(0, -SAVE_FILE_SUFFIX.length))
        .filter((slot) => SaveSlotSchema.safeParse(slot).success)
        .sort();
    },

    async loadSlot(
      gameId: string,
      slot: string,
    ): Promise<SaveSlotRecord | null> {
      const dir = resolveAuthorizedSavesDir(gameId);
      const safeSlot = assertValidSlot(slot);
      const filePath = join(dir, `${safeSlot}${SAVE_FILE_SUFFIX}`);
      const data = await readTextFile(filePath);
      if (data === null) {
        return null;
      }
      const updatedAt = getFileMtimeIso(filePath) ?? new Date().toISOString();
      return { slot: safeSlot, data, updatedAt };
    },

    async saveSlot(
      gameId: string,
      slot: string,
      data: string,
    ): Promise<SaveWriteResult> {
      const dir = resolveAuthorizedSavesDir(gameId);
      const safeSlot = assertValidSlot(slot);
      const filePath = join(dir, `${safeSlot}${SAVE_FILE_SUFFIX}`);
      await writeTextFile(filePath, data);
      const updatedAt = getFileMtimeIso(filePath) ?? new Date().toISOString();
      return { slot: safeSlot, updatedAt };
    },
  };
}
