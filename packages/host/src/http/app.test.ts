import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createAccessService,
  PIN_LOCKOUT_DURATION_MS,
  PIN_MAX_FAILED_ATTEMPTS,
} from "../access";
import { resolveDataDir } from "../runtime";
import { createHostApp } from "./app";
import { requireLoopback } from "./middleware";

const tempDirs: string[] = [];

async function makeTestApp() {
  const root = mkdtempSync(join(tmpdir(), "playhost-http-test-"));
  tempDirs.push(root);
  const dataDir = resolveDataDir({ overrideDir: join(root, "data") });
  let nowMs = 1_700_000_000_000;
  const accessService = await createAccessService({
    dataDir,
    now: () => nowMs,
  });
  const app = createHostApp({
    accessService,
    registerRoutes(hono) {
      hono.get("/games/game-1/img/title.png", (c) => c.text("image-bytes"));
      hono.post("/api/host-only", requireLoopback, (c) => c.json({ ok: true }));
    },
  });
  return {
    app,
    pin: accessService.getPin(),
    advanceTime: (ms: number) => {
      nowMs += ms;
    },
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("host HTTP access control", () => {
  test("blocks non-loopback access to protected game assets without PIN (R0005-1)", async () => {
    const { app } = await makeTestApp();
    const res = await app.request(
      "http://playhost.local/games/game-1/img/title.png",
      undefined,
      { remoteAddress: "192.168.1.50" },
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "pin_required" });
  });

  test("ignores spoofed forwarding headers when checking loopback (R0005-3)", async () => {
    const { app } = await makeTestApp();
    const res = await app.request(
      "http://playhost.local/games/game-1/img/title.png",
      {
        headers: {
          "X-Forwarded-For": "127.0.0.1",
          "X-Real-IP": "127.0.0.1",
          Forwarded: "for=127.0.0.1",
        },
      },
      { remoteAddress: "192.168.1.50" },
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "pin_required" });
  });

  test("exempts loopback player devices from PIN and reports isLoopback=true", async () => {
    const { app } = await makeTestApp();
    for (const remoteAddress of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
      const statusRes = await app.request(
        "http://localhost/api/access/status",
        undefined,
        { remoteAddress },
      );
      expect(statusRes.status).toBe(200);
      expect(await statusRes.json()).toEqual({
        authenticated: true,
        isLoopback: true,
      });

      const gameRes = await app.request(
        "http://localhost/games/game-1/img/title.png",
        undefined,
        { remoteAddress },
      );
      expect(gameRes.status).toBe(200);
      expect(await gameRes.text()).toBe("image-bytes");
    }
  });

  test("allows allowlisted status endpoint for non-loopback and authenticates via PIN cookie", async () => {
    const { app, pin } = await makeTestApp();
    const statusRes = await app.request(
      "http://playhost.local/api/access/status",
      undefined,
      { remoteAddress: "192.168.1.60" },
    );
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toEqual({
      authenticated: false,
      isLoopback: false,
    });

    const verifyRes = await app.request(
      "http://playhost.local/api/access/verify",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      },
      { remoteAddress: "192.168.1.60" },
    );
    expect(verifyRes.status).toBe(200);
    expect(await verifyRes.json()).toEqual({ ok: true });
    const setCookie = verifyRes.headers.get("set-cookie");
    expect(setCookie).toBeTruthy();

    const cookiePair = (setCookie ?? "").split(";")[0] ?? "";
    const gameRes = await app.request(
      "http://playhost.local/games/game-1/img/title.png",
      { headers: { Cookie: cookiePair } },
      { remoteAddress: "192.168.1.60" },
    );
    expect(gameRes.status).toBe(200);
    expect(await gameRes.text()).toBe("image-bytes");

    // Even with a valid PIN cookie, loopback-only routes remain forbidden.
    const hostOnlyRes = await app.request(
      "http://playhost.local/api/host-only",
      {
        method: "POST",
        headers: { Cookie: cookiePair },
      },
      { remoteAddress: "192.168.1.60" },
    );
    expect(hostOnlyRes.status).toBe(403);
    expect(await hostOnlyRes.json()).toEqual({ error: "loopback_only" });

    // Loopback player device passes requireLoopback.
    const localHostOnly = await app.request(
      "http://localhost/api/host-only",
      { method: "POST" },
      { remoteAddress: "127.0.0.1" },
    );
    expect(localHostOnly.status).toBe(200);
  });

  test("locks out brute-force attempts with 429 and Retry-After even on correct PIN (R0005-4)", async () => {
    const { app, pin, advanceTime } = await makeTestApp();
    const wrongPin = pin === "000000" ? "999999" : "000000";

    for (let i = 0; i < PIN_MAX_FAILED_ATTEMPTS; i += 1) {
      const failRes = await app.request(
        "http://playhost.local/api/access/verify",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pin: wrongPin }),
        },
        { remoteAddress: "192.168.1.70" },
      );
      expect(failRes.status).toBe(401);
      expect(await failRes.json()).toEqual({ error: "invalid_pin" });
    }

    const lockedRes = await app.request(
      "http://playhost.local/api/access/verify",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      },
      { remoteAddress: "192.168.1.70" },
    );
    expect(lockedRes.status).toBe(429);
    expect(lockedRes.headers.get("retry-after")).toBeTruthy();
    const body = (await lockedRes.json()) as {
      error: string;
      retryAfterSeconds: number;
    };
    expect(body.error).toBe("locked");
    expect(body.retryAfterSeconds).toBeGreaterThan(0);

    // Malformed payloads while locked still return 429 before schema validation.
    const malformedWhileLocked = await app.request(
      "http://playhost.local/api/access/verify",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: "abc" }),
      },
      { remoteAddress: "192.168.1.70" },
    );
    expect(malformedWhileLocked.status).toBe(429);

    advanceTime(PIN_LOCKOUT_DURATION_MS + 1);
    const okRes = await app.request(
      "http://playhost.local/api/access/verify",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      },
      { remoteAddress: "192.168.1.70" },
    );
    expect(okRes.status).toBe(200);
  });
});
