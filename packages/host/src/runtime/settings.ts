import { join, resolve } from "node:path";
import { type HostSettings, HostSettingsSchema } from "@playhost/contract";
import {
  expandHomePath,
  isOverlappingPath,
  resolveDataDir,
  resolveDefaultDropFolder,
} from "./data-dir";
import { readJsonFile, writeJsonFile } from "./fs";

const SETTINGS_FILE_NAME = "settings.json";

export class DropFolderOverlapError extends Error {
  constructor(dropFolder: string, dataDir: string) {
    super(
      `Drop folder "${dropFolder}" must not overlap with data directory "${dataDir}"`,
    );
    this.name = "DropFolderOverlapError";
  }
}

export function validateDropFolder(
  dropFolder: string,
  dataDir: string,
): string {
  const resolvedDropFolder = resolve(expandHomePath(dropFolder));
  const resolvedDataDir = resolve(expandHomePath(dataDir));
  if (isOverlappingPath(resolvedDropFolder, resolvedDataDir)) {
    throw new DropFolderOverlapError(resolvedDropFolder, resolvedDataDir);
  }
  return resolvedDropFolder;
}

export async function readHostSettings(options?: {
  dataDir?: string;
  defaultDropFolder?: string;
}): Promise<HostSettings> {
  const dataDir = resolveDataDir(
    options?.dataDir !== undefined
      ? { overrideDir: options.dataDir }
      : undefined,
  );
  const defaultDropFolder =
    options?.defaultDropFolder ?? resolveDefaultDropFolder();
  const settingsPath = join(dataDir, SETTINGS_FILE_NAME);
  const raw = await readJsonFile<unknown>(settingsPath);
  if (raw === null) {
    return { dropFolder: validateDropFolder(defaultDropFolder, dataDir) };
  }
  const parsed = HostSettingsSchema.parse(raw);
  return { dropFolder: validateDropFolder(parsed.dropFolder, dataDir) };
}

export async function writeHostSettings(options: {
  dataDir?: string;
  settings: HostSettings;
}): Promise<HostSettings> {
  const dataDir = resolveDataDir(
    options.dataDir !== undefined
      ? { overrideDir: options.dataDir }
      : undefined,
  );
  const parsed = HostSettingsSchema.parse(options.settings);
  const validated: HostSettings = {
    dropFolder: validateDropFolder(parsed.dropFolder, dataDir),
  };
  await writeJsonFile(join(dataDir, SETTINGS_FILE_NAME), validated);
  return validated;
}
