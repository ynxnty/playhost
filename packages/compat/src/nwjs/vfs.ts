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

function isInsideGameRoot(virtualPath: string): boolean {
  return (
    virtualPath === VIRTUAL_GAME_ROOT ||
    virtualPath.startsWith(`${VIRTUAL_GAME_ROOT}/`)
  );
}

function assertInsideGameRoot(virtualPath: string): void {
  if (!isInsideGameRoot(virtualPath)) {
    throw makeFsError(
      "EACCES",
      `access outside virtual game root is unsupported: "${virtualPath}"`,
    );
  }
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

function bytesToBinaryString(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i] ?? 0);
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof globalThis.btoa === "function") {
    return globalThis.btoa(bytesToBinaryString(bytes));
  }
  throw makeFsError("ENOTSUP", "base64 encoding requires btoa");
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += (bytes[i] ?? 0).toString(16).padStart(2, "0");
  }
  return out;
}

function formatBytesForEncoding(
  bytes: Uint8Array,
  encoding: string | null,
): string | Uint8Array {
  if (encoding === null) {
    return new Uint8Array(bytes);
  }
  if (encoding === "utf8" || encoding === "utf-8") {
    return decodeUtf8(bytes);
  }
  if (encoding === "latin1" || encoding === "binary" || encoding === "ascii") {
    return bytesToBinaryString(bytes);
  }
  if (encoding === "base64") {
    return bytesToBase64(bytes);
  }
  if (encoding === "hex") {
    return bytesToHex(bytes);
  }
  throw new TypeError(`Unsupported encoding: "${encoding}"`);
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

const FS_CONSTANTS = {
  F_OK: 0,
  X_OK: 1,
  W_OK: 2,
  R_OK: 4,
} as const;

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
  const parents: string[] = [];
  let parent = posixPath.dirname(virtualPath);
  while (isInsideGameRoot(parent) && !state.dirs.has(parent)) {
    if (state.files.has(parent)) {
      throw makeFsError("ENOTDIR", `parent path is a file: "${parent}"`);
    }
    parents.push(parent);
    if (parent === VIRTUAL_GAME_ROOT) {
      break;
    }
    parent = posixPath.dirname(parent);
  }
  for (const dir of parents) {
    state.dirs.add(dir);
    state.deleted.delete(dir);
  }
}

export interface VirtualFs {
  constants: typeof FS_CONSTANTS;
  existsSync: (inputPath: string) => boolean;
  accessSync: (inputPath: string) => void;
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
    const xhr = new Xhr();
    try {
      xhr.open("HEAD", buildGameAssetUrl(config.gameId, rel), false);
      xhr.send();
    } catch (error) {
      throw makeFsError(
        "EIO",
        `Network error while checking "${virtualPath}": ${String(error)}`,
      );
    }
    if (xhr.status === 404) {
      return null;
    }
    if (xhr.status < 200 || xhr.status >= 300) {
      throw makeFsError(
        "EIO",
        `Failed to inspect game asset "${virtualPath}" (HTTP ${xhr.status})`,
      );
    }
    return xhr;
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
    const isUtf8 = encoding === "utf8" || encoding === "utf-8";
    try {
      xhr.open("GET", buildGameAssetUrl(config.gameId, rel), false);
      if (!isUtf8) {
        xhr.overrideMimeType?.("text/plain; charset=x-user-defined");
      }
      xhr.send();
    } catch (error) {
      throw makeFsError(
        "EIO",
        `Network error while reading "${virtualPath}": ${String(error)}`,
      );
    }
    if (xhr.status === 404) {
      return null;
    }
    if (xhr.status < 200 || xhr.status >= 300) {
      throw makeFsError(
        "EIO",
        `Failed to read game asset "${virtualPath}" (HTTP ${xhr.status})`,
      );
    }
    if (isUtf8) {
      return xhr.responseText;
    }
    return formatBytesForEncoding(
      binaryStringToBytes(xhr.responseText),
      encoding,
    );
  };

  const asyncFetchGameAsset = async (
    virtualPath: string,
    method: "GET" | "HEAD",
  ) => {
    const rel = toGameRelativePath(virtualPath);
    const fetchFn = getFetch(targetGlobal);
    if (!rel || !fetchFn) {
      return null;
    }
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await fetchFn(buildGameAssetUrl(config.gameId, rel), {
        method,
        credentials: "same-origin",
      });
    } catch (error) {
      throw makeFsError(
        "EIO",
        `Network error while accessing "${virtualPath}": ${String(error)}`,
      );
    }
    if (res.status === 404) {
      return null;
    }
    if (!res.ok) {
      throw makeFsError(
        "EIO",
        `Failed to access game asset "${virtualPath}" (HTTP ${res.status})`,
      );
    }
    return res;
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
    constants: FS_CONSTANTS,

    existsSync(inputPath: string): boolean {
      const vp = normalizeVirtualPath(inputPath);
      if (memory.files.has(vp) || memory.dirs.has(vp)) {
        return true;
      }
      if (memory.deleted.has(vp)) {
        return false;
      }
      try {
        return syncHeadGameAsset(vp) !== null;
      } catch {
        return false;
      }
    },

    accessSync(inputPath: string): void {
      const vp = normalizeVirtualPath(inputPath);
      if (memory.files.has(vp) || memory.dirs.has(vp)) {
        return;
      }
      if (memory.deleted.has(vp)) {
        throw makeFsError("ENOENT", `no such file or directory "${vp}"`);
      }
      const head = syncHeadGameAsset(vp);
      if (!head) {
        throw makeFsError("ENOENT", `no such file or directory "${vp}"`);
      }
    },

    readFileSync(inputPath, options) {
      const vp = normalizeVirtualPath(inputPath);
      const encoding = parseEncoding(options);
      if (memory.dirs.has(vp)) {
        throw makeFsError("EISDIR", `illegal operation on a directory "${vp}"`);
      }
      const memFile = memory.files.get(vp);
      if (memFile) {
        return formatBytesForEncoding(memFile, encoding);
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
      assertInsideGameRoot(vp);
      if (memory.dirs.has(vp)) {
        throw makeFsError("EISDIR", `illegal operation on a directory "${vp}"`);
      }
      ensureMemoryParents(memory, vp);
      memory.deleted.delete(vp);
      memory.files.set(vp, toBytes(data));
    },

    appendFileSync(inputPath, data) {
      const vp = normalizeVirtualPath(inputPath);
      assertInsideGameRoot(vp);
      if (memory.dirs.has(vp)) {
        throw makeFsError("EISDIR", `illegal operation on a directory "${vp}"`);
      }
      const addition = toBytes(data);
      let existing = memory.files.get(vp);
      if (!existing && !memory.deleted.has(vp)) {
        const remote = syncGetGameAsset(vp, null);
        if (remote instanceof Uint8Array) {
          existing = remote;
        }
      }
      if (!existing) {
        sync.writeFileSync(vp, addition);
        return;
      }
      const combined = new Uint8Array(existing.length + addition.length);
      combined.set(existing, 0);
      combined.set(addition, existing.length);
      memory.deleted.delete(vp);
      memory.files.set(vp, combined);
    },

    mkdirSync(inputPath, options) {
      const vp = normalizeVirtualPath(inputPath);
      assertInsideGameRoot(vp);
      if (memory.files.has(vp)) {
        throw makeFsError("EEXIST", `file already exists "${vp}"`);
      }
      const recursive =
        typeof options === "object" && options !== null && options.recursive;
      if (recursive) {
        ensureMemoryParents(memory, vp);
      } else {
        const parent = posixPath.dirname(vp);
        if (parent !== vp && !memory.dirs.has(parent)) {
          throw makeFsError("ENOENT", `no such parent directory "${parent}"`);
        }
      }
      memory.deleted.delete(vp);
      memory.dirs.add(vp);
    },

    readdirSync(inputPath) {
      const vp = normalizeVirtualPath(inputPath);
      if (memory.files.has(vp)) {
        throw makeFsError("ENOTDIR", `not a directory "${vp}"`);
      }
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
      assertInsideGameRoot(vp);
      if (memory.dirs.has(vp)) {
        throw makeFsError("EISDIR", `illegal operation on a directory "${vp}"`);
      }
      if (!memory.files.delete(vp)) {
        throw makeFsError("ENOENT", `no such file "${vp}"`);
      }
      memory.deleted.add(vp);
    },

    rmdirSync(inputPath) {
      const vp = normalizeVirtualPath(inputPath);
      assertInsideGameRoot(vp);
      if (vp === VIRTUAL_GAME_ROOT) {
        throw makeFsError("EPERM", `cannot remove virtual game root "${vp}"`);
      }
      if (memory.files.has(vp)) {
        throw makeFsError("ENOTDIR", `not a directory "${vp}"`);
      }
      if (!memory.dirs.has(vp)) {
        throw makeFsError("ENOENT", `no such directory "${vp}"`);
      }
      if (listMemoryChildren(vp).length > 0) {
        throw makeFsError("ENOTEMPTY", `directory not empty "${vp}"`);
      }
      memory.dirs.delete(vp);
      memory.deleted.add(vp);
    },

    renameSync(oldPath, newPath) {
      const oldVp = normalizeVirtualPath(oldPath);
      const newVp = normalizeVirtualPath(newPath);
      assertInsideGameRoot(oldVp);
      assertInsideGameRoot(newVp);
      if (oldVp === newVp) {
        return;
      }

      const memFile = memory.files.get(oldVp);
      if (memFile) {
        if (memory.dirs.has(newVp)) {
          throw makeFsError(
            "EISDIR",
            `cannot overwrite directory "${newVp}" with file`,
          );
        }
        ensureMemoryParents(memory, newVp);
        memory.files.delete(oldVp);
        memory.deleted.add(oldVp);
        memory.deleted.delete(newVp);
        memory.files.set(newVp, memFile);
        return;
      }

      if (memory.dirs.has(oldVp)) {
        if (newVp.startsWith(`${oldVp}/`)) {
          throw makeFsError(
            "EINVAL",
            `cannot rename directory "${oldVp}" into itself "${newVp}"`,
          );
        }
        if (memory.files.has(newVp)) {
          throw makeFsError(
            "ENOTDIR",
            `cannot overwrite file "${newVp}" with directory`,
          );
        }
        ensureMemoryParents(memory, newVp);
        const oldPrefix = `${oldVp}/`;
        const movedFiles: Array<[string, string, Uint8Array]> = [];
        for (const [pathKey, bytes] of memory.files.entries()) {
          if (pathKey.startsWith(oldPrefix)) {
            movedFiles.push([
              pathKey,
              `${newVp}/${pathKey.slice(oldPrefix.length)}`,
              bytes,
            ]);
          }
        }
        const movedDirs: Array<[string, string]> = [];
        for (const dirKey of memory.dirs) {
          if (dirKey.startsWith(oldPrefix)) {
            movedDirs.push([
              dirKey,
              `${newVp}/${dirKey.slice(oldPrefix.length)}`,
            ]);
          }
        }
        memory.dirs.delete(oldVp);
        memory.deleted.add(oldVp);
        memory.dirs.add(newVp);
        memory.deleted.delete(newVp);
        for (const [fromKey, toKey, bytes] of movedFiles) {
          memory.files.delete(fromKey);
          memory.deleted.add(fromKey);
          memory.files.set(toKey, bytes);
          memory.deleted.delete(toKey);
        }
        for (const [fromDir, toDir] of movedDirs) {
          memory.dirs.delete(fromDir);
          memory.deleted.add(fromDir);
          memory.dirs.add(toDir);
          memory.deleted.delete(toDir);
        }
        return;
      }

      throw makeFsError("ENOENT", `no such file or directory "${oldVp}"`);
    },
  };

  const promises: VirtualFsPromises = {
    async readFile(inputPath, options) {
      const vp = normalizeVirtualPath(inputPath);
      const encoding = parseEncoding(options);
      if (memory.dirs.has(vp)) {
        throw makeFsError("EISDIR", `illegal operation on a directory "${vp}"`);
      }
      const memFile = memory.files.get(vp);
      if (memFile) {
        return formatBytesForEncoding(memFile, encoding);
      }
      if (memory.deleted.has(vp)) {
        throw makeFsError("ENOENT", `no such file "${vp}"`);
      }
      const res = await asyncFetchGameAsset(vp, "GET");
      if (!res) {
        throw makeFsError("ENOENT", `no such file "${vp}"`);
      }
      if (encoding === "utf8" || encoding === "utf-8") {
        return res.text();
      }
      return formatBytesForEncoding(
        new Uint8Array(await res.arrayBuffer()),
        encoding,
      );
    },

    async writeFile(inputPath, data) {
      sync.writeFileSync(inputPath, data);
    },

    async appendFile(inputPath, data) {
      const vp = normalizeVirtualPath(inputPath);
      assertInsideGameRoot(vp);
      if (memory.dirs.has(vp)) {
        throw makeFsError("EISDIR", `illegal operation on a directory "${vp}"`);
      }
      const addition = toBytes(data);
      let existing = memory.files.get(vp);
      if (!existing && !memory.deleted.has(vp)) {
        const res = await asyncFetchGameAsset(vp, "GET");
        if (res) {
          existing = new Uint8Array(await res.arrayBuffer());
        }
      }
      if (!existing) {
        sync.writeFileSync(vp, addition);
        return;
      }
      const combined = new Uint8Array(existing.length + addition.length);
      combined.set(existing, 0);
      combined.set(addition, existing.length);
      memory.deleted.delete(vp);
      memory.files.set(vp, combined);
    },

    async access(inputPath) {
      const vp = normalizeVirtualPath(inputPath);
      if (memory.files.has(vp) || memory.dirs.has(vp)) {
        return;
      }
      if (memory.deleted.has(vp)) {
        throw makeFsError("ENOENT", `no such file or directory "${vp}"`);
      }
      const res = await asyncFetchGameAsset(vp, "HEAD");
      if (!res) {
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
      const res = await asyncFetchGameAsset(vp, "HEAD");
      if (!res) {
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
