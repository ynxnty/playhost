import type { MiddlewareHandler } from "hono";
import {
  type AccessService,
  isLoopbackAddress,
  isPublicAllowlistedPath,
} from "../access";
import type { HostRequestEnv } from "../runtime";

export interface HostVariables {
  remoteAddress: string;
  isLoopback: boolean;
  authenticated: boolean;
}

export interface HostEnv {
  Bindings: HostRequestEnv;
  Variables: HostVariables;
}

export function createAccessMiddleware(
  accessService: AccessService,
): MiddlewareHandler<HostEnv> {
  return async (c, next) => {
    const remoteAddress = c.env?.remoteAddress ?? "";
    const isLoopback = isLoopbackAddress(remoteAddress);
    const cookieHeader = c.req.header("cookie");
    const authenticated =
      isLoopback || accessService.isDeviceCookieValid(cookieHeader);

    c.set("remoteAddress", remoteAddress);
    c.set("isLoopback", isLoopback);
    c.set("authenticated", authenticated);

    if (authenticated || isPublicAllowlistedPath(c.req.path)) {
      await next();
      return;
    }

    if (
      c.req.method === "GET" &&
      c.req.path === "/" &&
      (c.req.header("accept") ?? "").includes("text/html")
    ) {
      return c.redirect("/pin", 302);
    }

    return c.json({ error: "pin_required" as const }, 401);
  };
}

export const requireLoopback: MiddlewareHandler<HostEnv> = async (c, next) => {
  if (!c.get("isLoopback")) {
    return c.json({ error: "loopback_only" as const }, 403);
  }
  await next();
};
