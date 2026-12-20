import { join } from "node:path";
import { SafePluginNameSchema } from "@playhost/contract";
import type { LibraryService } from "../library";
import {
  readBinaryFile,
  readTextFile,
  resolveCanonicalPath,
  resolveContainedFile,
} from "../runtime";
import { type GamePatchScript, injectCompatScripts } from "./inject";
import { getContentType } from "./mime";
import {
  applyPluginListPatch,
  extractInjectedScripts,
  findReplacementPluginCode,
} from "./patch-apply";
import type { GamePatchStore } from "./patches";
import { resolveGameThumbnail } from "./thumbnail";

export const COMPAT_BUNDLE_URL_PATH = "/compat/compat.iife.js";

function extractPluginNameFromSubpath(rawSubpath: string): string | null {
  if (rawSubpath.includes("\\") || rawSubpath.includes("\0")) {
    return null;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawSubpath);
  } catch {
    return null;
  }
  if (decoded.includes("\\") || decoded.includes("\0")) {
    return null;
  }
  const segments: string[] = [];
  for (const part of decoded.split("/")) {
    if (part === "" || part === ".") {
      continue;
    }
    if (part === "..") {
      return null;
    }
    segments.push(part);
  }
  if (
    segments.length !== 3 ||
    segments[0]?.toLowerCase() !== "js" ||
    segments[1]?.toLowerCase() !== "plugins"
  ) {
    return null;
  }
  const fileName = segments[2] ?? "";
  if (!fileName.toLowerCase().endsWith(".js")) {
    return null;
  }
  const parsed = SafePluginNameSchema.safeParse(fileName.slice(0, -3));
  return parsed.success ? parsed.data : null;
}

export interface EmbeddedStaticAssets {
  compatBundle: Uint8Array;
  webAssets: ReadonlyMap<string, Uint8Array>;
}

const HASHED_VITE_ASSET_PATTERN =
  /^assets\/[^/]+-[A-Za-z0-9_-]{8}\.(?:js|mjs|css|woff2?)$/;

function normalizeEmbeddedSubpath(rawSubpath: string): string | null {
  if (rawSubpath.includes("\0") || rawSubpath.includes("\\")) {
    return null;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawSubpath);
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
  const segments: string[] = [];
  for (const part of decoded.split("/")) {
    if (part === "" || part === ".") {
      continue;
    }
    if (part === "..") {
      return null;
    }
    segments.push(part);
  }
  if (segments.length === 0) {
    return null;
  }
  return segments.join("/");
}

function webAssetCacheControl(normalizedPath: string): string {
  return HASHED_VITE_ASSET_PATTERN.test(normalizedPath)
    ? "public, max-age=31536000, immutable"
    : "no-cache";
}

export interface DeliveredAsset {
  body: Uint8Array;
  contentType: string;
  cacheControl?: string;
}

export interface DeliveryService {
  isGameAvailable: (gameId: string) => boolean;
  serveCompatBundle: () => Promise<DeliveredAsset | null>;
  serveGameThumbnail: (gameId: string) => Promise<DeliveredAsset | null>;
  serveWebIndex: () => Promise<DeliveredAsset | null>;
  serveWebAsset: (rawSubpath: string) => Promise<DeliveredAsset | null>;
  serveGameAsset: (
    gameId: string,
    rawSubpath: string,
  ) => Promise<DeliveredAsset | null>;
}

export function createDeliveryService(options: {
  libraryService: LibraryService;
  compatBundlePath?: string;
  webDistDir?: string;
  embeddedAssets?: EmbeddedStaticAssets;
  gamePatchStore?: GamePatchStore;
  resolveGamePatchScripts?: (
    gameId: string,
  ) => readonly GamePatchScript[] | Promise<readonly GamePatchScript[]>;
}): DeliveryService {
  const {
    libraryService,
    compatBundlePath,
    webDistDir,
    embeddedAssets,
    gamePatchStore,
    resolveGamePatchScripts,
  } = options;
  const encoder = new TextEncoder();

  return {
    isGameAvailable: (gameId) =>
      libraryService.getGame(gameId)?.status === "available",
    serveCompatBundle: async () => {
      // R0012-3: Load built compat artifact as static bytes; never import as code.
      const bytes = compatBundlePath
        ? await readBinaryFile(compatBundlePath)
        : (embeddedAssets?.compatBundle ?? null);
      if (!bytes) {
        return null;
      }
      return {
        body: bytes,
        contentType: "application/javascript; charset=utf-8",
        cacheControl: "no-store",
      };
    },
    serveGameThumbnail: async (gameId) => {
      const game = libraryService.getGame(gameId);
      if (game?.status !== "available") {
        return null;
      }
      return resolveGameThumbnail(game.contentRootPath);
    },
    serveWebIndex: async () => {
      let bytes: Uint8Array | null = null;
      if (webDistDir) {
        const resolvedPath = resolveContainedFile(webDistDir, "index.html");
        if (!resolvedPath) {
          return null;
        }
        bytes = await readBinaryFile(resolvedPath);
      } else {
        bytes = embeddedAssets?.webAssets.get("index.html") ?? null;
      }
      if (!bytes) {
        return null;
      }
      return {
        body: bytes,
        contentType: "text/html; charset=utf-8",
        cacheControl: "no-store",
      };
    },
    serveWebAsset: async (rawSubpath) => {
      if (webDistDir) {
        const normalized = rawSubpath.replace(/^\/+/, "");
        if (normalized.length === 0) {
          return null;
        }
        const resolvedPath = resolveContainedFile(webDistDir, normalized);
        if (!resolvedPath) {
          return null;
        }
        const bytes = await readBinaryFile(resolvedPath);
        if (!bytes) {
          return null;
        }
        return {
          body: bytes,
          contentType: getContentType(resolvedPath),
          cacheControl: webAssetCacheControl(normalized),
        };
      }
      if (!embeddedAssets) {
        return null;
      }
      const normalized = normalizeEmbeddedSubpath(rawSubpath);
      if (!normalized) {
        return null;
      }
      const bytes = embeddedAssets.webAssets.get(normalized);
      if (!bytes) {
        return null;
      }
      return {
        body: bytes,
        contentType: getContentType(normalized),
        cacheControl: webAssetCacheControl(normalized),
      };
    },
    serveGameAsset: async (gameId, rawSubpath) => {
      const game = libraryService.getGame(gameId);
      if (game?.status !== "available") {
        return null;
      }

      const normalizedSubpath =
        rawSubpath === "" || rawSubpath === "/" ? "index.html" : rawSubpath;
      const pluginName = gamePatchStore
        ? extractPluginNameFromSubpath(normalizedSubpath)
        : null;

      // Apply replace_plugin_file cleanly without touching the game folder on disk.
      if (gamePatchStore && pluginName !== null) {
        const patch = await gamePatchStore.getPatch(game.id);
        const replacement = findReplacementPluginCode(
          pluginName,
          patch.operations,
        );
        if (replacement !== null) {
          return {
            body: encoder.encode(replacement),
            contentType: "application/javascript; charset=utf-8",
            cacheControl: "no-store",
          };
        }
      }

      const resolvedPath = resolveContainedFile(
        game.contentRootPath,
        normalizedSubpath,
      );
      if (!resolvedPath) {
        return null;
      }

      const canonicalIndex = resolveCanonicalPath(
        join(game.contentRootPath, "index.html"),
      );
      if (resolvedPath === canonicalIndex) {
        const html = await readTextFile(resolvedPath);
        if (html === null) {
          return null;
        }
        const storedPatch = gamePatchStore
          ? await gamePatchStore.getPatch(game.id)
          : null;
        const storedScripts = storedPatch
          ? extractInjectedScripts(storedPatch.operations)
          : [];
        const extraScripts = resolveGamePatchScripts
          ? await resolveGamePatchScripts(game.id)
          : [];
        const gamePatchScripts = [...storedScripts, ...extraScripts];
        const injected = injectCompatScripts(html, {
          gameId: game.id,
          engine: game.engine,
          commonPatchSrc: COMPAT_BUNDLE_URL_PATH,
          gamePatchScripts,
        });
        return {
          body: encoder.encode(injected),
          contentType: "text/html; charset=utf-8",
          cacheControl: "no-store",
        };
      }

      const canonicalPluginsJs = resolveCanonicalPath(
        join(game.contentRootPath, "js", "plugins.js"),
      );
      if (gamePatchStore && resolvedPath === canonicalPluginsJs) {
        const patch = await gamePatchStore.getPatch(game.id);
        const hasPluginListOps = patch.operations.some(
          (op) =>
            op.type === "disable_plugin" || op.type === "set_plugin_params",
        );
        if (hasPluginListOps) {
          const rawPluginsJs = await readTextFile(resolvedPath);
          if (rawPluginsJs === null) {
            return null;
          }
          const patched = applyPluginListPatch(rawPluginsJs, patch.operations);
          return {
            body: encoder.encode(patched),
            contentType: "application/javascript; charset=utf-8",
            cacheControl: "no-store",
          };
        }
      }

      const bytes = await readBinaryFile(resolvedPath);
      if (!bytes) {
        return null;
      }
      const isPatchablePluginAsset =
        gamePatchStore !== undefined &&
        (resolvedPath === canonicalPluginsJs || pluginName !== null);
      return {
        body: bytes,
        contentType: getContentType(resolvedPath),
        ...(isPatchablePluginAsset ? { cacheControl: "no-store" } : {}),
      };
    },
  };
}
