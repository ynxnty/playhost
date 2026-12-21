import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  watch,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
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

export function listFiles(dirPath: string): string[] {
  const canonical = resolveCanonicalPath(dirPath);
  if (!isDirectory(canonical)) {
    return [];
  }
  return readdirSync(canonical)
    .filter((name) => isFile(join(canonical, name)))
    .sort();
}

export function getFileMtimeIso(filePath: string): string | null {
  try {
    const stat = statSync(filePath);
    return stat.isFile() ? stat.mtime.toISOString() : null;
  } catch {
    return null;
  }
}

export function listSubdirectories(dirPath: string): string[] {
  const canonical = resolveCanonicalPath(dirPath);
  if (!isDirectory(canonical)) {
    return [];
  }
  return readdirSync(canonical)
    .map((name) => join(canonical, name))
    .filter((fullPath) => isDirectory(fullPath))
    .map((fullPath) => resolveCanonicalPath(fullPath))
    .sort();
}

function snapshotDirectoryTree(dirPath: string, maxDepth = 2): string {
  if (!isDirectory(dirPath)) {
    return "missing";
  }
  const parts: string[] = [];
  const walk = (current: string, depth: number, prefix: string): void => {
    let names: string[];
    try {
      names = readdirSync(current).sort();
    } catch {
      return;
    }
    for (const name of names) {
      const fullPath = join(current, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      let stat: ReturnType<typeof statSync>;
      try {
        stat = statSync(fullPath);
      } catch {
        continue;
      }
      parts.push(`${rel}:${stat.isDirectory() ? "d" : "f"}:${stat.mtimeMs}`);
      if (stat.isDirectory() && depth < maxDepth) {
        walk(fullPath, depth + 1, rel);
      }
    }
  };
  walk(dirPath, 0, "");
  return parts.join("|");
}

export function watchDirectory(
  dirPath: string,
  onChange: () => void,
  options?: { debounceMs?: number; pollIntervalMs?: number },
): { close: () => void } {
  const canonical = resolveCanonicalPath(dirPath);
  const debounceMs = options?.debounceMs ?? 150;
  const pollIntervalMs = options?.pollIntervalMs ?? 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;

  const scheduleChange = (): void => {
    if (closed) {
      return;
    }
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = null;
      if (!closed) {
        onChange();
      }
    }, debounceMs);
  };

  let watcher: ReturnType<typeof watch> | null = null;
  try {
    watcher = watch(canonical, { recursive: true }, scheduleChange);
  } catch {
    watcher = null;
  }

  let pollTimer: ReturnType<typeof setInterval> | null = null;
  if (pollIntervalMs > 0) {
    let lastSnapshot = snapshotDirectoryTree(canonical);
    pollTimer = setInterval(() => {
      if (closed) {
        return;
      }
      const nextSnapshot = snapshotDirectoryTree(canonical);
      if (nextSnapshot !== lastSnapshot) {
        lastSnapshot = nextSnapshot;
        scheduleChange();
      }
    }, pollIntervalMs);
  }

  return {
    close: () => {
      if (closed) {
        return;
      }
      closed = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      watcher?.close();
    },
  };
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

export async function readBinaryFile(
  filePath: string,
): Promise<Uint8Array | null> {
  const file = Bun.file(filePath);
  if (!(await file.exists())) {
    return null;
  }
  return file.bytes();
}

export function resolveContainedFile(
  rootDir: string,
  relativeRequestPath: string,
): string | null {
  if (
    relativeRequestPath.includes("\0") ||
    relativeRequestPath.includes("\\")
  ) {
    return null;
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(relativeRequestPath);
  } catch {
    return null;
  }
  if (
    decoded.includes("\0") ||
    decoded.includes("\\") ||
    /%2e/i.test(decoded) ||
    /%5c/i.test(decoded)
  ) {
    return null;
  }

  const trimmed = decoded.replace(/^\/+/, "");
  const segments = trimmed.split("/").filter((s) => s.length > 0);
  if (segments.includes("..")) {
    return null;
  }

  const canonicalRoot = resolveCanonicalPath(rootDir);
  if (!isDirectory(canonicalRoot)) {
    return null;
  }

  const candidate = resolve(canonicalRoot, ...segments);
  if (!isFile(candidate)) {
    return null;
  }

  let realCandidate: string;
  try {
    realCandidate = realpathSync(candidate);
  } catch {
    return null;
  }

  const rel = relative(canonicalRoot, realCandidate);
  if (
    rel === "" ||
    rel === ".." ||
    rel.startsWith(`..${sep}`) ||
    isAbsolute(rel)
  ) {
    return null;
  }
  return realCandidate;
}

export async function readJsonFile<T>(filePath: string): Promise<T | null> {
  const text = await readTextFile(filePath);
  if (text === null) {
    return null;
  }
  return JSON.parse(text) as T;
}

export async function writeTextFile(
  filePath: string,
  content: string,
  options?: { mode?: number },
): Promise<void> {
  const parent = dirname(filePath);
  ensureDir(parent);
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

export async function writeBinaryFile(
  filePath: string,
  content: Uint8Array,
  options?: { mode?: number },
): Promise<void> {
  const parent = dirname(filePath);
  ensureDir(parent);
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

export async function writeJsonFile(
  filePath: string,
  value: unknown,
  options?: { mode?: number },
): Promise<void> {
  await writeTextFile(filePath, `${JSON.stringify(value, null, 2)}\n`, options);
}

export function appendTextFile(filePath: string, content: string): void {
  ensureDir(dirname(filePath));
  appendFileSync(filePath, content, "utf8");
}
