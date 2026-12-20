import type { CompatRuntimeConfig } from "@playhost/contract";
import { posixPath } from "./posix-path";

export const VIRTUAL_GAME_ROOT = "/game";

export type NwjsTargetGlobal = Record<string, unknown>;

interface XhrLike {
  open: (method: string, url: string, async: boolean) => void;
  send: (body?: string | null) => void;
  overrideMimeType?: (mime: string) => void;
  getResponseHeader?: (name: string) => string | null;
  status: number;
  responseText: string;
}

type XhrCtor = new () => XhrLike;

type FetchLike = (
  input: string,
  init?: {
    method?: string;
    credentials?: "same-origin" | "include" | "omit";
    cache?: "no-store" | "default";
  },
) => Promise<{
  ok: boolean;
  status: number;
  text: () => Promise<string>;
  arrayBuffer: () => Promise<ArrayBuffer>;
  headers?: { get?: (name: string) => string | null };
}>;

interface FsErrnoError extends Error {
  code: string;
}

function makeFsError(code: string, message: string): FsErrnoError {
  const err = new Error(`${code}: ${message}`) as FsErrnoError;
  err.code = code;
  return err;
}

function normalizeVirtualPath(inputPath: string): string {
  const resolved = posixPath.resolve(VIRTUAL_GAME_ROOT, inputPath);
  if (resolved.length > 1 && resolved.endsWith("/")) {
    return resolved.slice(0, -1);
  }
  return resolved;
}

function toGameRelativePath(virtualPath: string): string | null {
  const prefix = `${VIRTUAL_GAME_ROOT}/`;
  if (!virtualPath.startsWith(prefix)) {
    return null;
  }
  const rel = virtualPath.slice(prefix.length);
  return rel.length > 0 ? rel : null;
}

function buildGameAssetUrl(gameId: string, relPath: string): string {
  const encoded = relPath
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `/games/${encodeURIComponent(gameId)}/${encoded}`;
}

function encodeUtf8(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder("utf-8").decode(bytes);
}

function parseEncoding(
  options?: string | { encoding?: string | null } | null,
): string | null {
  if (typeof options === "string") {
    return options.toLowerCase();
  }
  if (
    options &&
    typeof options === "object" &&
    typeof options.encoding === "string"
  ) {
    return options.encoding.toLowerCase();
  }
  return null;
}

function toBytes(data: string | Uint8Array): Uint8Array {
  if (typeof data === "string") {
    return encodeUtf8(data);
  }
  return new Uint8Array(data);
}

function binaryStringToBytes(raw: string): Uint8Array {
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    bytes[i] = raw.charCodeAt(i) & 0xff;
  }
  return bytes;
}

function getXhrCtor(targetGlobal: NwjsTargetGlobal): XhrCtor | null {
  const ctor =
    (targetGlobal.XMLHttpRequest as XhrCtor | undefined) ??
    (globalThis as unknown as NwjsTargetGlobal).XMLHttpRequest;
  return typeof ctor === "function" ? (ctor as XhrCtor) : null;
}

function getFetch(targetGlobal: NwjsTargetGlobal): FetchLike | null {
  const fn =
    (targetGlobal.fetch as FetchLike | undefined) ??
    (globalThis as unknown as NwjsTargetGlobal).fetch;
  return typeof fn === "function" ? (fn as FetchLike) : null;
}

function makeStat(params: { isDir: boolean; size: number; mtimeMs?: number }) {
  const mtimeMs = params.mtimeMs ?? Date.now();
  return {
    isFile: () => !params.isDir,
    isDirectory: () => params.isDir,
    size: params.size,
    mtimeMs,
    mtime: new Date(mtimeMs),
  };
}

interface MemoryFsState {
  files: Map<string, Uint8Array>;
  dirs: Set<string>;
  deleted: Set<string>;
}

function createMemoryFsState(): MemoryFsState {
  return {
    files: new Map<string, Uint8Array>(),
    dirs: new Set<string>([VIRTUAL_GAME_ROOT]),
    deleted: new Set<string>(),
  };
}

function ensureMemoryParents(state: MemoryFsState, virtualPath: string): void {
  let parent = posixPath.dirname(virtualPath);
  while (parent !== "/" && !state.dirs.has(parent)) {
    state.dirs.add(parent);
    state.deleted.delete(parent);
    const next = posixPath.dirname(parent);
    if (next === parent) {
      break;
    }
    parent = next;
  }
}

export interface VirtualFs {
  existsSync: (inputPath: string) => boolean;
  readFileSync: (
    inputPath: string,
    options?: string | { encoding?: string | null } | null,
  ) => string | Uint8Array;
  writeFileSync: (inputPath: string, data: string | Uint8Array) => void;
  appendFileSync: (inputPath: string, data: string | Uint8Array) => void;
  mkdirSync: (
    inputPath: string,
    options?: { recursive?: boolean } | number,
  ) => void;
  readdirSync: (inputPath: string) => string[];
  statSync: (inputPath: string) => ReturnType<typeof makeStat>;
  unlinkSync: (inputPath: string) => void;
  rmdirSync: (inputPath: string) => void;
  renameSync: (oldPath: string, newPath: string) => void;
}

export interface VirtualFsPromises {
  readFile: (
    inputPath: string,
    options?: string | { encoding?: string | null } | null,
  ) => Promise<string | Uint8Array>;
  writeFile: (inputPath: string, data: string | Uint8Array) => Promise<void>;
  appendFile: (inputPath: string, data: string | Uint8Array) => Promise<void>;
  access: (inputPath: string) => Promise<void>;
  stat: (inputPath: string) => Promise<ReturnType<typeof makeStat>>;
  readdir: (inputPath: string) => Promise<string[]>;
  mkdir: (
    inputPath: string,
    options?: { recursive?: boolean } | number,
  ) => Promise<void>;
  unlink: (inputPath: string) => Promise<void>;
  rmdir: (inputPath: string) => Promise<void>;
  rename: (oldPath: string, newPath: string) => Promise<void>;
}

/**
 * Creates a read-only HTTP-backed virtual filesystem for `/game/*` paired with
 * an ephemeral in-memory layer for session writes. Never modifies the host
 * game folder (R0001-1) or browser storage (R0003-1).
 */
export function createVirtualFsBundle(
  config: CompatRuntimeConfig,
  targetGlobal: NwjsTargetGlobal,
): { sync: VirtualFs; promises: VirtualFsPromises } {
  const memory = createMemoryFsState();

  const syncHeadGameAsset = (virtualPath: string): XhrLike | null => {
    const rel = toGameRelativePath(virtualPath);
    if (!rel) {
      return null;
    }
    const Xhr = getXhrCtor(targetGlobal);
    if (!Xhr) {
      return null;
    }
    try {
      const xhr = new Xhr();
      xhr.open("HEAD", buildGameAssetUrl(config.gameId, rel), false);
      xhr.send();
      if (xhr.status >= 200 && xhr.status < 300) {
        return xhr;
      }
      return null;
    } catch {
      return null;
    }
  };

  const syncGetGameAsset = (
    virtualPath: string,
    encoding: string | null,
  ): string | Uint8Array | null => {
    const rel = toGameRelativePath(virtualPath);
    if (!rel) {
      return null;
    }
    const Xhr = getXhrCtor(targetGlobal);
    if (!Xhr) {
      return null;
    }
    const xhr = new Xhr();
    xhr.open("GET", buildGameAssetUrl(config.gameId, rel), false);
    if (!encoding) {
      xhr.overrideMimeType?.("text/plain; charset=x-user-defined");
    }
    xhr.send();
    if (xhr.status === 404) {
      return null;
    }
    if (xhr.status < 200 || xhr.status >= 300) {
      throw makeFsError(
        "EIO",
        `Failed to read game asset "${virtualPath}" (HTTP ${xhr.status})`,
      );
    }
    if (encoding === "utf8" || encoding === "utf-8") {
      return xhr.responseText;
    }
    return binaryStringToBytes(xhr.responseText);
  };

  const listMemoryChildren = (dirPath: string): string[] => {
    const prefix = dirPath === "/" ? "/" : `${dirPath}/`;
    const names = new Set<string>();
    for (const filePath of memory.files.keys()) {
      if (filePath.startsWith(prefix)) {
        const rest = filePath.slice(prefix.length);
        const child = rest.split("/")[0];
        if (child) names.add(child);
      }
    }
    for (const subDir of memory.dirs) {
      if (subDir.startsWith(prefix)) {
        const rest = subDir.slice(prefix.length);
        const child = rest.split("/")[0];
        if (child) names.add(child);
      }
    }
    return Array.from(names).sort();
  };

  const sync: VirtualFs = {
    existsSync(inputPath: string): boolean {
      const vp = normalizeVirtualPath(inputPath);
      if (memory.files.has(vp) || memory.dirs.has(vp)) {
        return true;
      }
      if (memory.deleted.has(vp)) {
        return false;
      }
      return syncHeadGameAsset(vp) !== null;
    },

    readFileSync(inputPath, options) {
      const vp = normalizeVirtualPath(inputPath);
      const encoding = parseEncoding(options);
      const memFile = memory.files.get(vp);
      if (memFile) {
        return encoding === "utf8" || encoding === "utf-8"
          ? decodeUtf8(memFile)
          : new Uint8Array(memFile);
      }
      if (memory.deleted.has(vp)) {
        throw makeFsError("ENOENT", `no such file "${vp}"`);
      }
      const fetched = syncGetGameAsset(vp, encoding);
      if (fetched === null) {
        throw makeFsError("ENOENT", `no such file "${vp}"`);
      }
      return fetched;
    },

    writeFileSync(inputPath, data) {
      const vp = normalizeVirtualPath(inputPath);
      ensureMemoryParents(memory, vp);
      memory.deleted.delete(vp);
      memory.dirs.delete(vp);
      memory.files.set(vp, toBytes(data));
    },

    appendFileSync(inputPath, data) {
      const vp = normalizeVirtualPath(inputPath);
      const existing = memory.files.get(vp);
      const addition = toBytes(data);
      if (!existing) {
        sync.writeFileSync(vp, addition);
        return;
      }
      const combined = new Uint8Array(existing.length + addition.length);
      combined.set(existing, 0);
      combined.set(addition, existing.length);
      memory.files.set(vp, combined);
    },

    mkdirSync(inputPath, options) {
      const vp = normalizeVirtualPath(inputPath);
      const recursive =
        typeof options === "object" && options !== null && options.recursive;
      if (recursive) {
        ensureMemoryParents(memory, vp);
      }
      memory.deleted.delete(vp);
      memory.dirs.add(vp);
    },

    readdirSync(inputPath) {
      const vp = normalizeVirtualPath(inputPath);
      if (!memory.dirs.has(vp)) {
        throw makeFsError("ENOENT", `no such directory "${vp}"`);
      }
      return listMemoryChildren(vp);
    },

    statSync(inputPath) {
      const vp = normalizeVirtualPath(inputPath);
      const memFile = memory.files.get(vp);
      if (memFile) {
        return makeStat({ isDir: false, size: memFile.length });
      }
      if (memory.dirs.has(vp)) {
        return makeStat({ isDir: true, size: 0 });
      }
      if (memory.deleted.has(vp)) {
        throw makeFsError("ENOENT", `no such file or directory "${vp}"`);
      }
      const head = syncHeadGameAsset(vp);
      if (!head) {
        throw makeFsError("ENOENT", `no such file or directory "${vp}"`);
      }
      const rawLength = head.getResponseHeader?.("Content-Length");
      const size = rawLength ? Number.parseInt(rawLength, 10) || 0 : 0;
      return makeStat({ isDir: false, size });
    },

    unlinkSync(inputPath) {
      const vp = normalizeVirtualPath(inputPath);
      if (!memory.files.delete(vp)) {
        throw makeFsError("ENOENT", `no such file "${vp}"`);
      }
      memory.deleted.add(vp);
    },

    rmdirSync(inputPath) {
      const vp = normalizeVirtualPath(inputPath);
      if (vp === VIRTUAL_GAME_ROOT) {
        return;
      }
      if (!memory.dirs.delete(vp)) {
        throw makeFsError("ENOENT", `no such directory "${vp}"`);
      }
      memory.deleted.add(vp);
    },

    renameSync(oldPath, newPath) {
      const oldVp = normalizeVirtualPath(oldPath);
      const newVp = normalizeVirtualPath(newPath);
      const memFile = memory.files.get(oldVp);
      if (memFile) {
        memory.files.delete(oldVp);
        memory.deleted.add(oldVp);
        ensureMemoryParents(memory, newVp);
        memory.deleted.delete(newVp);
        memory.files.set(newVp, memFile);
        return;
      }
      if (memory.dirs.has(oldVp)) {
        memory.dirs.delete(oldVp);
        memory.deleted.add(oldVp);
        ensureMemoryParents(memory, newVp);
        memory.deleted.delete(newVp);
        memory.dirs.add(newVp);
        return;
      }
      throw makeFsError("ENOENT", `no such file or directory "${oldVp}"`);
    },
  };

  const promises: VirtualFsPromises = {
    async readFile(inputPath, options) {
      const vp = normalizeVirtualPath(inputPath);
      const encoding = parseEncoding(options);
      const memFile = memory.files.get(vp);
      if (memFile) {
        return encoding === "utf8" || encoding === "utf-8"
          ? decodeUtf8(memFile)
          : new Uint8Array(memFile);
      }
      if (memory.deleted.has(vp)) {
        throw makeFsError("ENOENT", `no such file "${vp}"`);
      }
      const rel = toGameRelativePath(vp);
      const fetchFn = getFetch(targetGlobal);
      if (!rel || !fetchFn) {
        throw makeFsError("ENOENT", `no such file "${vp}"`);
      }
      const res = await fetchFn(buildGameAssetUrl(config.gameId, rel), {
        method: "GET",
        credentials: "same-origin",
      });
      if (res.status === 404) {
        throw makeFsError("ENOENT", `no such file "${vp}"`);
      }
      if (!res.ok) {
        throw makeFsError(
          "EIO",
          `Failed to read game asset "${vp}" (HTTP ${res.status})`,
        );
      }
      if (encoding === "utf8" || encoding === "utf-8") {
        return res.text();
      }
      return new Uint8Array(await res.arrayBuffer());
    },

    async writeFile(inputPath, data) {
      sync.writeFileSync(inputPath, data);
    },

    async appendFile(inputPath, data) {
      sync.appendFileSync(inputPath, data);
    },

    async access(inputPath) {
      const vp = normalizeVirtualPath(inputPath);
      if (memory.files.has(vp) || memory.dirs.has(vp)) {
        return;
      }
      if (memory.deleted.has(vp)) {
        throw makeFsError("ENOENT", `no such file or directory "${vp}"`);
      }
      const rel = toGameRelativePath(vp);
      const fetchFn = getFetch(targetGlobal);
      if (!rel || !fetchFn) {
        throw makeFsError("ENOENT", `no such file or directory "${vp}"`);
      }
      const res = await fetchFn(buildGameAssetUrl(config.gameId, rel), {
        method: "HEAD",
        credentials: "same-origin",
      });
      if (!res.ok) {
        throw makeFsError("ENOENT", `no such file or directory "${vp}"`);
      }
    },

    async stat(inputPath) {
      const vp = normalizeVirtualPath(inputPath);
      const memFile = memory.files.get(vp);
      if (memFile) {
        return makeStat({ isDir: false, size: memFile.length });
      }
      if (memory.dirs.has(vp)) {
        return makeStat({ isDir: true, size: 0 });
      }
      if (memory.deleted.has(vp)) {
        throw makeFsError("ENOENT", `no such file or directory "${vp}"`);
      }
      const rel = toGameRelativePath(vp);
      const fetchFn = getFetch(targetGlobal);
      if (!rel || !fetchFn) {
        throw makeFsError("ENOENT", `no such file or directory "${vp}"`);
      }
      const res = await fetchFn(buildGameAssetUrl(config.gameId, rel), {
        method: "HEAD",
        credentials: "same-origin",
      });
      if (!res.ok) {
        throw makeFsError("ENOENT", `no such file or directory "${vp}"`);
      }
      const rawLength = res.headers?.get?.("Content-Length");
      const size = rawLength ? Number.parseInt(rawLength, 10) || 0 : 0;
      return makeStat({ isDir: false, size });
    },

    async readdir(inputPath) {
      return sync.readdirSync(inputPath);
    },

    async mkdir(inputPath, options) {
      sync.mkdirSync(inputPath, options);
    },

    async unlink(inputPath) {
      sync.unlinkSync(inputPath);
    },

    async rmdir(inputPath) {
      sync.rmdirSync(inputPath);
    },

    async rename(oldPath, newPath) {
      sync.renameSync(oldPath, newPath);
    },
  };

  return { sync, promises };
}
