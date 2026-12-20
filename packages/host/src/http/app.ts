import { PinVerifyRequestSchema } from "@playhost/contract";
import { Hono } from "hono";
import type { AccessService } from "../access";
import { createAccessMiddleware, type HostEnv } from "./middleware";

export function createHostApp(options: {
  accessService: AccessService;
  registerRoutes?: (app: Hono<HostEnv>) => void;
}) {
  const { accessService, registerRoutes } = options;
  const app = new Hono<HostEnv>();

  app.use("*", createAccessMiddleware(accessService));

  app.get("/api/access/status", (c) => {
    return c.json({
      authenticated: c.get("authenticated"),
      isLoopback: c.get("isLoopback"),
    });
  });

  app.post("/api/access/verify", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = PinVerifyRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "invalid_pin" as const }, 400);
    }

    const result = accessService.verifyPinAttempt(
      c.get("remoteAddress"),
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

  registerRoutes?.(app);
  return app;
}

export type HostApp = ReturnType<typeof createHostApp>;
