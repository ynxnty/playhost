import { PinVerifyRequestSchema } from "@playhost/contract";
import { Hono } from "hono";
import type { AccessService } from "../access";
import { createAccessMiddleware, type HostEnv } from "./middleware";

export function createHostApp(options: {
  accessService: AccessService;
  registerRoutes?: (app: Hono<HostEnv>) => void;
}) {
  const { accessService, registerRoutes } = options;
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
    });

  registerRoutes?.(app as unknown as Hono<HostEnv>);
  return app;
}

export type HostApp = ReturnType<typeof createHostApp>;
