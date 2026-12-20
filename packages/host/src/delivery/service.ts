import { join } from "node:path";
import type { LibraryService } from "../library";
import {
  readBinaryFile,
  readTextFile,
  resolveCanonicalPath,
  resolveContainedFile,
} from "../runtime";
import { type GamePatchScript, injectCompatScripts } from "./inject";
import { getContentType } from "./mime";
import { resolveGameThumbnail } from "./thumbnail";

export const COMPAT_BUNDLE_URL_PATH = "/compat/compat.iife.js";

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
  compatBundlePath: string;
  webDistDir?: string;
  resolveGamePatchScripts?: (
    gameId: string,
  ) => readonly GamePatchScript[] | Promise<readonly GamePatchScript[]>;
}): DeliveryService {
  const {
    libraryService,
    compatBundlePath,
    webDistDir,
    resolveGamePatchScripts,
  } = options;
  const encoder = new TextEncoder();

  return {
    isGameAvailable: (gameId) =>
      libraryService.getGame(gameId)?.status === "available",
    serveCompatBundle: async () => {
      // R0012-3: Load built compat artifact as static bytes; never import as code.
      const bytes = await readBinaryFile(compatBundlePath);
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
      if (!webDistDir) {
        return null;
      }
      const resolvedPath = resolveContainedFile(webDistDir, "index.html");
      if (!resolvedPath) {
        return null;
      }
      const bytes = await readBinaryFile(resolvedPath);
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
      if (!webDistDir) {
        return null;
      }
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
      const isHashedViteAsset =
        /^assets\/[^/]+-[A-Za-z0-9_-]{8}\.(?:js|mjs|css|woff2?)$/.test(
          normalized,
        );
      const cacheControl = isHashedViteAsset
        ? "public, max-age=31536000, immutable"
        : "no-cache";
      return {
        body: bytes,
        contentType: getContentType(resolvedPath),
        cacheControl,
      };
    },
    serveGameAsset: async (gameId, rawSubpath) => {
      const game = libraryService.getGame(gameId);
      if (game?.status !== "available") {
        return null;
      }

      const normalizedSubpath =
        rawSubpath === "" || rawSubpath === "/" ? "index.html" : rawSubpath;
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
        const gamePatchScripts = resolveGamePatchScripts
          ? await resolveGamePatchScripts(game.id)
          : [];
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

      const bytes = await readBinaryFile(resolvedPath);
      if (!bytes) {
        return null;
      }
      return {
        body: bytes,
        contentType: getContentType(resolvedPath),
      };
    },
  };
}
