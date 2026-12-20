import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { expandHomePath } from "./data-dir";

export function pathExists(targetPath: string): boolean {
  return existsSync(targetPath);
}

export function isDirectory(targetPath: string): boolean {
  try {
    return statSync(targetPath).isDirectory();
  } catch {
    return false;
  }
}

export function isFile(targetPath: string): boolean {
  try {
    return statSync(targetPath).isFile();
  } catch {
    return false;
  }
}

export function resolveCanonicalPath(targetPath: string): string {
  const expanded = resolve(expandHomePath(targetPath));
  if (existsSync(expanded)) {
    return realpathSync(expanded);
  }
  return expanded;
}

export function ensureDir(dirPath: string): void {
  mkdirSync(dirPath, { recursive: true });
}

export async function readTextFile(filePath: string): Promise<string | null> {
  const file = Bun.file(filePath);
  if (!(await file.exists())) {
    return null;
  }
  return file.text();
}

export async function readJsonFile<T>(filePath: string): Promise<T | null> {
  const text = await readTextFile(filePath);
  if (text === null) {
    return null;
  }
  return JSON.parse(text) as T;
}

export async function writeJsonFile(
  filePath: string,
  value: unknown,
  options?: { mode?: number },
): Promise<void> {
  const parent = dirname(filePath);
  ensureDir(parent);
  const content = `${JSON.stringify(value, null, 2)}\n`;
  const tempPath = `${filePath}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await Bun.write(tempPath, content);
    if (options?.mode !== undefined) {
      chmodSync(tempPath, options.mode);
    }
    renameSync(tempPath, filePath);
  } catch (error) {
    if (existsSync(tempPath)) {
      rmSync(tempPath, { force: true });
    }
    throw error;
  }
}
