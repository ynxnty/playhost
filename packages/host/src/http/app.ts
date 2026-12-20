import {
  ConfirmRelinkRequestSchema,
  PinVerifyRequestSchema,
  RegisterGameRequestSchema,
  SaveDataPayloadSchema,
  UpdateGamePatchRequestSchema,
} from "@playhost/contract";
import { Hono } from "hono";
import type { AccessService } from "../access";
import {
  COMPAT_BUNDLE_URL_PATH,
  type DeliveredAsset,
  type DeliveryService,
  type GamePatchStore,
  InvalidGamePatchError,
  PatchGameNotFoundError,
} from "../delivery";
import type { DiscoveryService } from "../discovery";
import {
  AlreadyRegisteredError,
  GameFolderOverlapError,
  GameNotFoundError,
  InvalidGameFolderError,
  InvalidSystemJsonError,
  type LibraryService,
  toPublicGameSummary,
  UnsupportedEngineError,
} from "../library";
import {
  InvalidSaveSlotError,
  SaveGameNotFoundError,
  type SavesService,
} from "../saves";
import {
  createAccessMiddleware,
  type HostEnv,
  requireLoopback,
} from "./middleware";

function toAssetResponse(asset: DeliveredAsset): Response {
  const headers: Record<string, string> = {
    "Content-Type": asset.contentType,
    "Content-Length": String(asset.body.byteLength),
  };
  if (asset.cacheControl) {
    headers["Cache-Control"] = asset.cacheControl;
  }
  return new Response(new Uint8Array(asset.body), { status: 200, headers });
}

export function createHostApp(options: {
  accessService: AccessService;
  libraryService?: LibraryService;
  deliveryService?: DeliveryService;
  discoveryService?: DiscoveryService;
  gamePatchStore?: GamePatchStore;
  savesService?: SavesService;
  registerRoutes?: (app: Hono<HostEnv>) => void;
}) {
  const {
    accessService,
    libraryService,
    deliveryService,
    discoveryService,
    gamePatchStore,
    savesService,
    registerRoutes,
  } = options;
  const app = new Hono<HostEnv>()
    .use("*", createAccessMiddleware(accessService))
    .get("/", async (c) => {
      const asset = await deliveryService?.serveWebIndex();
      if (!asset) {
        return c.json({ error: "not_found" as const }, 404);
      }
      return toAssetResponse(asset);
    })
    .get("/pin", async (c) => {
      const asset = await deliveryService?.serveWebIndex();
      if (!asset) {
        return c.json({ error: "not_found" as const }, 404);
      }
      return toAssetResponse(asset);
    })
    .get("/manifest.webmanifest", async (c) => {
      const asset = await deliveryService?.serveWebAsset(
        "manifest.webmanifest",
      );
      if (!asset) {
        return c.json({ error: "not_found" as const }, 404);
      }
      return toAssetResponse(asset);
    })
    .get("/favicon.ico", async (c) => {
      const asset = await deliveryService?.serveWebAsset("favicon.ico");
      if (!asset) {
        return c.json({ error: "not_found" as const }, 404);
      }
      return toAssetResponse(asset);
    })
    .get("/assets/*", async (c) => {
      const rawUrlPath = new URL(c.req.url).pathname;
      const subpath = rawUrlPath.startsWith("/")
        ? rawUrlPath.slice(1)
        : rawUrlPath;
      const asset = await deliveryService?.serveWebAsset(subpath);
      if (!asset) {
        return c.json({ error: "not_found" as const }, 404);
      }
      return toAssetResponse(asset);
    })
    .get("/api/access/status", (c) => {
      c.header("Cache-Control", "no-store");
      return c.json({
        authenticated: c.get("authenticated"),
        isLoopback: c.get("isLoopback"),
      });
    })
    .get("/api/discovery", requireLoopback, (c) => {
      if (!discoveryService) {
        return c.json({ error: "not_configured" as const }, 503);
      }
      const info = discoveryService.getDiscoveryInfo();
      const pin = accessService.getPin();
      c.header("Cache-Control", "no-store");
      return c.json({ ...info, pin }, 200);
    })
    .post("/api/access/verify", async (c) => {
      const remoteAddress = c.get("remoteAddress");
      const lockStatus = accessService.checkLock(remoteAddress);
      if (lockStatus.locked) {
        c.header("Retry-After", String(lockStatus.retryAfterSeconds));
        return c.json(
          {
            error: "locked" as const,
            retryAfterSeconds: lockStatus.retryAfterSeconds,
          },
          429,
        );
      }

      const body = await c.req.json().catch(() => null);
      const parsed = PinVerifyRequestSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: "invalid_pin" as const }, 400);
      }

      const result = accessService.verifyPinAttempt(
        remoteAddress,
        parsed.data.pin,
      );
      if (result.status === "locked") {
        c.header("Retry-After", String(result.retryAfterSeconds));
        return c.json(
          {
            error: "locked" as const,
            retryAfterSeconds: result.retryAfterSeconds,
          },
          429,
        );
      }
      if (result.status === "invalid") {
        return c.json({ error: "invalid_pin" as const }, 401);
      }

      c.header("Set-Cookie", result.setCookieHeader);
      return c.json({ ok: true as const }, 200);
    })
    .get("/api/library", (c) => {
      if (!libraryService) {
        return c.json({ error: "not_configured" as const }, 503);
      }
      c.header("Cache-Control", "no-store");
      return c.json(
        { games: libraryService.listGames().map(toPublicGameSummary) },
        200,
      );
    })
    .post("/api/library/register", requireLoopback, async (c) => {
      if (!libraryService) {
        return c.json({ error: "not_configured" as const }, 503);
      }
      const contentType = c.req.header("content-type") ?? "";
      if (!contentType.toLowerCase().includes("application/json")) {
        return c.json({ error: "invalid_content_type" as const }, 415);
      }
      const body = await c.req.json().catch(() => null);
      const parsed = RegisterGameRequestSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: "invalid_path" as const }, 400);
      }

      try {
        const game = await libraryService.registerByPath(
          parsed.data.folderPath,
        );
        return c.json({ game }, 201);
      } catch (error) {
        if (error instanceof InvalidGameFolderError) {
          return c.json({ error: "invalid_path" as const }, 400);
        }
        if (error instanceof GameFolderOverlapError) {
          return c.json({ error: "data_dir_overlap" as const }, 400);
        }
        if (error instanceof UnsupportedEngineError) {
          return c.json({ error: "unsupported_engine" as const }, 422);
        }
        if (error instanceof InvalidSystemJsonError) {
          return c.json({ error: "invalid_system_json" as const }, 422);
        }
        if (error instanceof AlreadyRegisteredError) {
          return c.json({ error: "already_registered" as const }, 409);
        }
        throw error;
      }
    })
    .get("/api/library/relink-candidates", requireLoopback, (c) => {
      if (!libraryService) {
        return c.json({ error: "not_configured" as const }, 503);
      }
      c.header("Cache-Control", "no-store");
      return c.json(
        { candidates: libraryService.getPendingRelinkCandidates() },
        200,
      );
    })
    .post("/api/library/relink", requireLoopback, async (c) => {
      if (!libraryService) {
        return c.json({ error: "not_configured" as const }, 503);
      }
      const contentType = c.req.header("content-type") ?? "";
      if (!contentType.toLowerCase().includes("application/json")) {
        return c.json({ error: "invalid_content_type" as const }, 415);
      }
      const body = await c.req.json().catch(() => null);
      const parsed = ConfirmRelinkRequestSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: "invalid_request" as const }, 400);
      }

      try {
        const game = await libraryService.relinkGame(parsed.data);
        return c.json({ game }, 200);
      } catch (error) {
        if (error instanceof GameNotFoundError) {
          return c.json({ error: "game_not_found" as const }, 404);
        }
        if (error instanceof InvalidGameFolderError) {
          return c.json({ error: "invalid_path" as const }, 400);
        }
        if (error instanceof GameFolderOverlapError) {
          return c.json({ error: "data_dir_overlap" as const }, 400);
        }
        if (error instanceof UnsupportedEngineError) {
          return c.json({ error: "unsupported_engine" as const }, 422);
        }
        if (error instanceof InvalidSystemJsonError) {
          return c.json({ error: "invalid_system_json" as const }, 422);
        }
        if (error instanceof AlreadyRegisteredError) {
          return c.json({ error: "already_registered" as const }, 409);
        }
        throw error;
      }
    })
    .get(COMPAT_BUNDLE_URL_PATH, async (c) => {
      if (!deliveryService) {
        return c.json({ error: "not_found" as const }, 404);
      }
      const asset = await deliveryService.serveCompatBundle();
      if (!asset) {
        return c.json({ error: "not_found" as const }, 404);
      }
      return toAssetResponse(asset);
    })
    .get("/api/games/:gameId/patch", requireLoopback, async (c) => {
      if (!gamePatchStore) {
        return c.json({ error: "not_configured" as const }, 503);
      }
      const gameId = c.req.param("gameId");
      try {
        const patch = await gamePatchStore.getPatch(gameId);
        c.header("Cache-Control", "no-store");
        return c.json({ gameId, patch }, 200);
      } catch (error) {
        if (error instanceof PatchGameNotFoundError) {
          return c.json({ error: "game_not_found" as const }, 404);
        }
        if (error instanceof InvalidGamePatchError) {
          return c.json({ error: "invalid_patch" as const }, 500);
        }
        throw error;
      }
    })
    .put("/api/games/:gameId/patch", requireLoopback, async (c) => {
      if (!gamePatchStore) {
        return c.json({ error: "not_configured" as const }, 503);
      }
      const contentType = c.req.header("content-type") ?? "";
      if (!contentType.toLowerCase().includes("application/json")) {
        return c.json({ error: "invalid_content_type" as const }, 415);
      }
      const body = await c.req.json().catch(() => null);
      const parsed = UpdateGamePatchRequestSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: "invalid_patch" as const }, 400);
      }
      const gameId = c.req.param("gameId");
      try {
        const patch = await gamePatchStore.savePatch(gameId, parsed.data);
        c.header("Cache-Control", "no-store");
        return c.json({ gameId, patch }, 200);
      } catch (error) {
        if (error instanceof PatchGameNotFoundError) {
          return c.json({ error: "game_not_found" as const }, 404);
        }
        if (error instanceof InvalidGamePatchError) {
          return c.json({ error: "invalid_patch" as const }, 400);
        }
        throw error;
      }
    })
    .get("/games/:gameId", (c) => {
      const gameId = c.req.param("gameId");
      if (!deliveryService?.isGameAvailable(gameId)) {
        return c.json({ error: "not_found" as const }, 404);
      }
      return c.redirect(`/games/${encodeURIComponent(gameId)}/`, 302);
    })
    .get("/api/games/:gameId/thumbnail", async (c) => {
      if (!deliveryService) {
        return c.json({ error: "not_found" as const }, 404);
      }
      const asset = await deliveryService.serveGameThumbnail(
        c.req.param("gameId"),
      );
      if (!asset) {
        return c.json({ error: "not_found" as const }, 404);
      }
      return toAssetResponse(asset);
    })
    .get("/games/:gameId/", async (c) => {
      if (!deliveryService) {
        return c.json({ error: "not_found" as const }, 404);
      }
      const gameId = c.req.param("gameId");
      try {
        const asset = await deliveryService.serveGameAsset(
          gameId,
          "index.html",
        );
        if (!asset) {
          return c.json({ error: "not_found" as const }, 404);
        }
        if (c.req.method === "GET") {
          await libraryService?.markGamePlayed(gameId);
        }
        return toAssetResponse(asset);
      } catch (error) {
        if (error instanceof InvalidGamePatchError) {
          return c.json({ error: "invalid_patch" as const }, 500);
        }
        throw error;
      }
    })
    .get("/games/:gameId/*", async (c) => {
      if (!deliveryService) {
        return c.json({ error: "not_found" as const }, 404);
      }
      const gameId = c.req.param("gameId");
      const prefix = `/games/${gameId}/`;
      const rawUrlPath = new URL(c.req.url).pathname;
      const subpath = rawUrlPath.startsWith(prefix)
        ? rawUrlPath.slice(prefix.length)
        : c.req.path.slice(prefix.length);
      try {
        const asset = await deliveryService.serveGameAsset(gameId, subpath);
        if (!asset) {
          return c.json({ error: "not_found" as const }, 404);
        }
        return toAssetResponse(asset);
      } catch (error) {
        if (error instanceof InvalidGamePatchError) {
          return c.json({ error: "invalid_patch" as const }, 500);
        }
        throw error;
      }
    })
    .get("/api/games/:gameId/saves", (c) => {
      if (!savesService) {
        return c.json({ error: "not_configured" as const }, 503);
      }
      try {
        const slots = savesService.listSlots(c.req.param("gameId"));
        c.header("Cache-Control", "no-store");
        return c.json({ slots }, 200);
      } catch (error) {
        if (error instanceof SaveGameNotFoundError) {
          return c.json({ error: "game_not_found" as const }, 404);
        }
        throw error;
      }
    })
    .get("/api/games/:gameId/saves/:slot", async (c) => {
      if (!savesService) {
        return c.json({ error: "not_configured" as const }, 503);
      }
      try {
        const record = await savesService.loadSlot(
          c.req.param("gameId"),
          c.req.param("slot"),
        );
        if (!record) {
          c.header("Cache-Control", "no-store");
          return c.json({ error: "save_not_found" as const }, 404);
        }
        c.header("Cache-Control", "no-store");
        return c.json(record, 200);
      } catch (error) {
        if (error instanceof SaveGameNotFoundError) {
          return c.json({ error: "game_not_found" as const }, 404);
        }
        if (error instanceof InvalidSaveSlotError) {
          return c.json({ error: "invalid_slot" as const }, 400);
        }
        throw error;
      }
    })
    .put("/api/games/:gameId/saves/:slot", async (c) => {
      if (!savesService) {
        return c.json({ error: "not_configured" as const }, 503);
      }
      const contentType = c.req.header("content-type") ?? "";
      if (!contentType.toLowerCase().includes("application/json")) {
        return c.json({ error: "invalid_content_type" as const }, 415);
      }
      const body = await c.req.json().catch(() => null);
      const parsed = SaveDataPayloadSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: "invalid_payload" as const }, 400);
      }
      try {
        const result = await savesService.saveSlot(
          c.req.param("gameId"),
          c.req.param("slot"),
          parsed.data.data,
        );
        c.header("Cache-Control", "no-store");
        return c.json(result, 200);
      } catch (error) {
        if (error instanceof SaveGameNotFoundError) {
          return c.json({ error: "game_not_found" as const }, 404);
        }
        if (error instanceof InvalidSaveSlotError) {
          return c.json({ error: "invalid_slot" as const }, 400);
        }
        throw error;
      }
    });

  registerRoutes?.(app as unknown as Hono<HostEnv>);
  return app;
}

export type HostApp = ReturnType<typeof createHostApp>;
