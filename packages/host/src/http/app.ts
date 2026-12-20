import {
  ConfirmRelinkRequestSchema,
  PinVerifyRequestSchema,
  RegisterGameRequestSchema,
} from "@playhost/contract";
import { Hono } from "hono";
import type { AccessService } from "../access";
import {
  COMPAT_BUNDLE_URL_PATH,
  type DeliveredAsset,
  type DeliveryService,
} from "../delivery";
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
  createAccessMiddleware,
  type HostEnv,
  requireLoopback,
} from "./middleware";

function toAssetResponse(asset: DeliveredAsset): Response {
  const headers: Record<string, string> = {
    "Content-Type": asset.contentType,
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
  registerRoutes?: (app: Hono<HostEnv>) => void;
}) {
  const { accessService, libraryService, deliveryService, registerRoutes } =
    options;
  const app = new Hono<HostEnv>()
    .use("*", createAccessMiddleware(accessService))
    .get("/api/access/status", (c) => {
      return c.json({
        authenticated: c.get("authenticated"),
        isLoopback: c.get("isLoopback"),
      });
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
    .get("/games/:gameId", (c) => {
      const gameId = c.req.param("gameId");
      if (deliveryService && !libraryService?.getGame(gameId)) {
        return c.json({ error: "not_found" as const }, 404);
      }
      return c.redirect(`/games/${encodeURIComponent(gameId)}/`, 302);
    })
    .get("/games/:gameId/", async (c) => {
      if (!deliveryService) {
        return c.json({ error: "not_found" as const }, 404);
      }
      const asset = await deliveryService.serveGameAsset(
        c.req.param("gameId"),
        "index.html",
      );
      if (!asset) {
        return c.json({ error: "not_found" as const }, 404);
      }
      return toAssetResponse(asset);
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
      const asset = await deliveryService.serveGameAsset(gameId, subpath);
      if (!asset) {
        return c.json({ error: "not_found" as const }, 404);
      }
      return toAssetResponse(asset);
    });

  registerRoutes?.(app as unknown as Hono<HostEnv>);
  return app;
}

export type HostApp = ReturnType<typeof createHostApp>;
