import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  createAccessService,
  PIN_LOCKOUT_DURATION_MS,
  PIN_MAX_FAILED_ATTEMPTS,
} from "../access";
import {
  COMPAT_BUNDLE_URL_PATH,
  createDeliveryService,
  createGamePatchStore,
  GAME_PATCH_FILENAME,
} from "../delivery";
import { createDiscoveryService, encodeQrCode } from "../discovery";
import { createLibraryService } from "../library";
import { resolveDataDir, resolveGamePatchDir } from "../runtime";
import { createSavesService } from "../saves";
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
  const libraryService = await createLibraryService({ dataDir });
  const app = createHostApp({
    accessService,
    libraryService,
    registerRoutes(hono) {
      hono.get("/api/protected-check", (c) => c.text("image-bytes"));
      hono.post("/api/host-only", requireLoopback, (c) => c.json({ ok: true }));
    },
  });
  return {
    root,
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
        "http://localhost/api/protected-check",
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
      "http://playhost.local/api/protected-check",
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

  test("registers MV/MZ games only from loopback and rejects non-loopback even with PIN (R0004-2)", async () => {
    const { root, app, pin } = await makeTestApp();
    const rawMvDir = join(root, "mv-sample");
    mkdirSync(join(rawMvDir, "js"), { recursive: true });
    mkdirSync(join(rawMvDir, "data"), { recursive: true });
    writeFileSync(join(rawMvDir, "index.html"), "<html></html>", "utf8");
    writeFileSync(join(rawMvDir, "js", "rpg_core.js"), "// core", "utf8");
    writeFileSync(
      join(rawMvDir, "data", "System.json"),
      JSON.stringify({ gameTitle: "HTTP MV" }),
      "utf8",
    );
    const mvDir = realpathSync(rawMvDir);

    const verifyRes = await app.request(
      "http://playhost.local/api/access/verify",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      },
      { remoteAddress: "192.168.1.80" },
    );
    const cookiePair =
      (verifyRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

    // Non-loopback with valid PIN cookie is rejected with 403.
    const remoteReg = await app.request(
      "http://playhost.local/api/library/register",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookiePair,
        },
        body: JSON.stringify({ folderPath: mvDir }),
      },
      { remoteAddress: "192.168.1.80" },
    );
    expect(remoteReg.status).toBe(403);
    expect(await remoteReg.json()).toEqual({ error: "loopback_only" });

    // Loopback succeeds with 201 and GET /api/library returns the game.
    const localReg = await app.request(
      "http://localhost/api/library/register",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folderPath: mvDir }),
      },
      { remoteAddress: "127.0.0.1" },
    );
    expect(localReg.status).toBe(201);
    const regBody = (await localReg.json()) as { game: { title: string } };
    expect(regBody.game.title).toBe("HTTP MV");

    const listRes = await app.request(
      "http://playhost.local/api/library",
      { headers: { Cookie: cookiePair } },
      { remoteAddress: "192.168.1.80" },
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      games: Record<string, unknown>[];
    };
    expect(listBody.games.map((g) => g.title)).toEqual(["HTTP MV"]);
    // Host filesystem paths must never be exposed via LAN-accessible GET /api/library.
    expect(listBody.games[0]).not.toHaveProperty("folderPath");
    expect(listBody.games[0]).not.toHaveProperty("contentRootPath");

    // Non-MV/MZ folder returns 422.
    const emptyDir = join(root, "empty");
    mkdirSync(emptyDir, { recursive: true });
    const badRes = await app.request(
      "http://localhost/api/library/register",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folderPath: emptyDir }),
      },
      { remoteAddress: "127.0.0.1" },
    );
    expect(badRes.status).toBe(422);
    expect(await badRes.json()).toEqual({ error: "unsupported_engine" });
  });

  test("exposes relink-candidates and relink confirmation only to loopback", async () => {
    const { root, app, pin } = await makeTestApp();
    const verifyRes = await app.request(
      "http://playhost.local/api/access/verify",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      },
      { remoteAddress: "192.168.1.85" },
    );
    const cookiePair =
      (verifyRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

    const remoteCandidates = await app.request(
      "http://playhost.local/api/library/relink-candidates",
      { headers: { Cookie: cookiePair } },
      { remoteAddress: "192.168.1.85" },
    );
    expect(remoteCandidates.status).toBe(403);

    const remoteRelink = await app.request(
      "http://playhost.local/api/library/relink",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookiePair },
        body: JSON.stringify({ gameId: "missing", folderPath: root }),
      },
      { remoteAddress: "192.168.1.85" },
    );
    expect(remoteRelink.status).toBe(403);

    const localCandidates = await app.request(
      "http://localhost/api/library/relink-candidates",
      undefined,
      { remoteAddress: "127.0.0.1" },
    );
    expect(localCandidates.status).toBe(200);
    expect(await localCandidates.json()).toEqual({ candidates: [] });

    const localMissing = await app.request(
      "http://localhost/api/library/relink",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gameId: "no-such-id", folderPath: root }),
      },
      { remoteAddress: "127.0.0.1" },
    );
    expect(localMissing.status).toBe(404);
    expect(await localMissing.json()).toEqual({ error: "game_not_found" });
  });

  test("delivers registered MV game HTML, encrypted assets, and compat bundle behind PIN", async () => {
    const root = mkdtempSync(join(tmpdir(), "playhost-http-delivery-"));
    tempDirs.push(root);
    const dataDir = resolveDataDir({ overrideDir: join(root, "data") });
    const rawGame = join(root, "mv-game");
    mkdirSync(join(rawGame, "js"), { recursive: true });
    mkdirSync(join(rawGame, "data"), { recursive: true });
    mkdirSync(join(rawGame, "img", "titles1"), { recursive: true });
    writeFileSync(
      join(rawGame, "index.html"),
      `<!DOCTYPE html><html><head></head><body><script src="js/rpg_core.js"></script></body></html>`,
      "utf8",
    );
    writeFileSync(join(rawGame, "js", "rpg_core.js"), "// mv", "utf8");
    writeFileSync(
      join(rawGame, "data", "System.json"),
      JSON.stringify({ gameTitle: "Playable MV", hasEncryptedImages: true }),
      "utf8",
    );
    const encrypted = new Uint8Array([
      0x52, 0x50, 0x47, 0x4d, 0x56, 0x00, 0x01, 0x02,
    ]);
    writeFileSync(join(rawGame, "img", "titles1", "Title.rpgmvp"), encrypted);
    writeFileSync(join(root, "secret.txt"), "nope", "utf8");

    const accessService = await createAccessService({ dataDir });
    const libraryService = await createLibraryService({ dataDir });
    const game = await libraryService.registerByPath(realpathSync(rawGame));
    const deliveryService = createDeliveryService({
      libraryService,
      compatBundlePath: resolve(
        import.meta.dir,
        "..",
        "..",
        "..",
        "compat",
        "dist",
        "compat.iife.js",
      ),
    });
    const app = createHostApp({
      accessService,
      libraryService,
      deliveryService,
    });

    // Non-loopback without PIN is blocked for game HTML, assets, and compat bundle.
    expect(
      (
        await app.request(
          `http://playhost.local/games/${game.id}/`,
          undefined,
          {
            remoteAddress: "192.168.1.90",
          },
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await app.request(
          `http://playhost.local${COMPAT_BUNDLE_URL_PATH}`,
          undefined,
          { remoteAddress: "192.168.1.90" },
        )
      ).status,
    ).toBe(401);

    // Redirect without trailing slash.
    const redirectRes = await app.request(
      `http://localhost/games/${game.id}`,
      undefined,
      { remoteAddress: "127.0.0.1" },
    );
    expect(redirectRes.status).toBe(302);
    expect(redirectRes.headers.get("location")).toBe(`/games/${game.id}/`);

    // HTML includes injected config and common patch before rpg_core.js.
    const htmlRes = await app.request(
      `http://localhost/games/${game.id}/`,
      undefined,
      { remoteAddress: "127.0.0.1" },
    );
    expect(htmlRes.status).toBe(200);
    const html = await htmlRes.text();
    expect(html).toContain(COMPAT_BUNDLE_URL_PATH);
    expect(html.indexOf(COMPAT_BUNDLE_URL_PATH)).toBeLessThan(
      html.indexOf("js/rpg_core.js"),
    );

    // Encrypted binary asset served verbatim.
    const assetRes = await app.request(
      `http://localhost/games/${game.id}/img/titles1/Title.rpgmvp`,
      undefined,
      { remoteAddress: "127.0.0.1" },
    );
    expect(assetRes.status).toBe(200);
    expect(new Uint8Array(await assetRes.arrayBuffer())).toEqual(encrypted);

    // Path traversal blocked.
    const travRes = await app.request(
      `http://localhost/games/${game.id}/%2e%2e/secret.txt`,
      undefined,
      { remoteAddress: "127.0.0.1" },
    );
    expect(travRes.status).toBe(404);

    // Built compat bundle served as static JS.
    const bundleRes = await app.request(
      `http://localhost${COMPAT_BUNDLE_URL_PATH}`,
      undefined,
      { remoteAddress: "127.0.0.1" },
    );
    expect(bundleRes.status).toBe(200);
    expect(bundleRes.headers.get("content-type")).toBe(
      "application/javascript; charset=utf-8",
    );
  });

  test("serves PIN-protected save-data endpoints with no delete route (R0003-2, R0003-4)", async () => {
    const root = mkdtempSync(join(tmpdir(), "playhost-http-saves-"));
    tempDirs.push(root);
    const dataDir = resolveDataDir({ overrideDir: join(root, "data") });
    const rawGame = join(root, "mv-game");
    mkdirSync(join(rawGame, "js"), { recursive: true });
    mkdirSync(join(rawGame, "data"), { recursive: true });
    writeFileSync(
      join(rawGame, "index.html"),
      `<!DOCTYPE html><html><head></head><body><script src="js/rpg_core.js"></script></body></html>`,
      "utf8",
    );
    writeFileSync(join(rawGame, "js", "rpg_core.js"), "// mv", "utf8");
    writeFileSync(
      join(rawGame, "data", "System.json"),
      JSON.stringify({ gameTitle: "Saveable MV" }),
      "utf8",
    );

    const accessService = await createAccessService({ dataDir });
    const libraryService = await createLibraryService({ dataDir });
    const game = await libraryService.registerByPath(realpathSync(rawGame));
    const savesService = createSavesService({
      dataDir,
      isKnownGame: (id) => libraryService.getGame(id) !== undefined,
    });
    const app = createHostApp({
      accessService,
      libraryService,
      savesService,
    });
    const pin = await accessService.getPin();

    // Non-loopback without PIN is blocked.
    expect(
      (
        await app.request(
          `http://playhost.local/api/games/${game.id}/saves`,
          undefined,
          { remoteAddress: "192.168.1.91" },
        )
      ).status,
    ).toBe(401);

    // Non-loopback with valid PIN can write & read saves.
    const verifyRes = await app.request(
      "http://playhost.local/api/access/verify",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      },
      { remoteAddress: "192.168.1.91" },
    );
    const cookiePair =
      (verifyRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

    const putRes = await app.request(
      `http://playhost.local/api/games/${game.id}/saves/file1`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookiePair },
        body: JSON.stringify({ data: "encoded-save-1" }),
      },
      { remoteAddress: "192.168.1.91" },
    );
    expect(putRes.status).toBe(200);
    expect(putRes.headers.get("cache-control")).toBe("no-store");

    // Loopback sees the saved slot immediately.
    const listRes = await app.request(
      `http://localhost/api/games/${game.id}/saves`,
      undefined,
      { remoteAddress: "127.0.0.1" },
    );
    expect(listRes.status).toBe(200);
    expect(listRes.headers.get("cache-control")).toBe("no-store");
    expect(await listRes.json()).toEqual({ slots: ["file1"] });

    const getRes = await app.request(
      `http://localhost/api/games/${game.id}/saves/file1`,
      undefined,
      { remoteAddress: "127.0.0.1" },
    );
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("cache-control")).toBe("no-store");
    const getBody = (await getRes.json()) as { slot: string; data: string };
    expect(getBody.slot).toBe("file1");
    expect(getBody.data).toBe("encoded-save-1");

    // Missing slot, unknown game, invalid slot, invalid payload, and DELETE route.
    expect(
      (
        await app.request(
          `http://localhost/api/games/${game.id}/saves/file99`,
          undefined,
          { remoteAddress: "127.0.0.1" },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await app.request(
          "http://localhost/api/games/unknown_game_01/saves",
          undefined,
          { remoteAddress: "127.0.0.1" },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await app.request(
          `http://localhost/api/games/${game.id}/saves/.bad`,
          undefined,
          { remoteAddress: "127.0.0.1" },
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await app.request(
          `http://localhost/api/games/${game.id}/saves/file1`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ wrong: 1 }),
          },
          { remoteAddress: "127.0.0.1" },
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await app.request(
          `http://localhost/api/games/${game.id}/saves/file1`,
          { method: "DELETE" },
          { remoteAddress: "127.0.0.1" },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await app.request(
          `http://localhost/api/games/${game.id}/saves`,
          { method: "DELETE" },
          { remoteAddress: "127.0.0.1" },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await app.request(
          `http://localhost/api/games/${game.id}/saves/file1`,
          {
            method: "PUT",
            headers: { "Content-Type": "text/plain" },
            body: "not-json",
          },
          { remoteAddress: "127.0.0.1" },
        )
      ).status,
    ).toBe(415);
    expect(
      (
        await app.request(
          "http://localhost/api/games/unknown_game_01/saves/file1",
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ data: "x" }),
          },
          { remoteAddress: "127.0.0.1" },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await app.request(
          `http://localhost/api/games/${game.id}/saves/.bad`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ data: "x" }),
          },
          { remoteAddress: "127.0.0.1" },
        )
      ).status,
    ).toBe(400);

    // 404 save_not_found still sends Cache-Control: no-store.
    const missingSlotRes = await app.request(
      `http://localhost/api/games/${game.id}/saves/file77`,
      undefined,
      { remoteAddress: "127.0.0.1" },
    );
    expect(missingSlotRes.headers.get("cache-control")).toBe("no-store");

    // Without savesService configured, endpoints return 503.
    const unconfiguredApp = createHostApp({ accessService, libraryService });
    expect(
      (
        await unconfiguredApp.request(
          `http://localhost/api/games/${game.id}/saves`,
          undefined,
          { remoteAddress: "127.0.0.1" },
        )
      ).status,
    ).toBe(503);
  });

  test("serves web UI routes, redirects unauthenticated LAN HTML / to /pin, decrypts thumbnails, and updates lastPlayedAt", async () => {
    const root = mkdtempSync(join(tmpdir(), "playhost-web-http-"));
    tempDirs.push(root);
    const dataDir = resolveDataDir({ overrideDir: join(root, "data") });
    const webDistDir = join(root, "web-dist");
    mkdirSync(join(webDistDir, "assets"), { recursive: true });
    writeFileSync(join(webDistDir, "index.html"), "<html>Web SPA</html>");
    writeFileSync(
      join(webDistDir, "manifest.webmanifest"),
      JSON.stringify({ name: "App", display: "standalone" }),
    );
    writeFileSync(join(webDistDir, "assets", "app.js"), "/* bundle */");
    writeFileSync(join(webDistDir, "assets", "apple-touch-icon.png"), "png");
    writeFileSync(join(webDistDir, "favicon.ico"), "ico");

    const gameDir = join(root, "mv-game");
    mkdirSync(join(gameDir, "js"), { recursive: true });
    mkdirSync(join(gameDir, "data"), { recursive: true });
    mkdirSync(join(gameDir, "img", "titles1"), { recursive: true });
    writeFileSync(
      join(gameDir, "index.html"),
      `<!DOCTYPE html><html><body><script src="js/main.js"></script></body></html>`,
    );
    writeFileSync(join(gameDir, "js", "rpg_core.js"), "// mv");
    writeFileSync(join(gameDir, "js", "main.js"), "// main");
    const keyHex = "00112233445566778899aabbccddeeff";
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    ]);
    const enc = new Uint8Array(16 + pngBytes.byteLength);
    enc.set([
      0x52, 0x50, 0x47, 0x4d, 0x56, 0x00, 0x00, 0x00, 0x00, 0x03, 0x01, 0x00,
      0x00, 0x00, 0x00, 0x00,
    ]);
    enc.set(pngBytes, 16);
    for (let i = 0; i < 16; i += 1) {
      enc[16 + i] =
        (enc[16 + i] ?? 0) ^
        Number.parseInt(keyHex.slice(i * 2, i * 2 + 2), 16);
    }
    writeFileSync(join(gameDir, "img", "titles1", "Title.rpgmvp"), enc);
    writeFileSync(
      join(gameDir, "data", "System.json"),
      JSON.stringify({
        gameTitle: "Thumb MV",
        title1Name: "Title",
        hasEncryptedImages: true,
        encryptionKey: keyHex,
      }),
    );

    const accessService = await createAccessService({ dataDir });
    const libraryService = await createLibraryService({
      dataDir,
      now: () => "2026-12-20T15:00:00.000Z",
    });
    const game = await libraryService.registerByPath(gameDir);
    const deliveryService = createDeliveryService({
      libraryService,
      compatBundlePath: resolve(
        import.meta.dir,
        "..",
        "..",
        "..",
        "compat",
        "dist",
        "compat.iife.js",
      ),
      webDistDir,
    });
    const app = createHostApp({
      accessService,
      libraryService,
      deliveryService,
    });

    // Unauthenticated LAN HTML / redirects to /pin; non-HTML gets 401.
    const lanHtmlRoot = await app.request(
      "http://playhost.local/",
      { headers: { Accept: "text/html" } },
      { remoteAddress: "192.168.1.40" },
    );
    expect(lanHtmlRoot.status).toBe(302);
    expect(lanHtmlRoot.headers.get("location")).toBe("/pin");

    const lanJsonRoot = await app.request(
      "http://playhost.local/",
      { headers: { Accept: "application/json" } },
      { remoteAddress: "192.168.1.40" },
    );
    expect(lanJsonRoot.status).toBe(401);

    // Allowlisted SPA assets are served without PIN.
    expect(
      (
        await app.request("http://playhost.local/pin", undefined, {
          remoteAddress: "192.168.1.40",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request(
          "http://playhost.local/manifest.webmanifest",
          undefined,
          { remoteAddress: "192.168.1.40" },
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request("http://playhost.local/assets/app.js", undefined, {
          remoteAddress: "192.168.1.40",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request("http://playhost.local/favicon.ico", undefined, {
          remoteAddress: "192.168.1.40",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request(
          "http://playhost.local/assets/apple-touch-icon.png",
          undefined,
          { remoteAddress: "192.168.1.40" },
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request("http://playhost.local/api/library", undefined, {
          remoteAddress: "192.168.1.40",
        })
      ).status,
    ).toBe(401);

    // Thumbnail requires PIN on LAN.
    expect(
      (
        await app.request(
          `http://playhost.local/api/games/${game.id}/thumbnail`,
          undefined,
          { remoteAddress: "192.168.1.40" },
        )
      ).status,
    ).toBe(401);

    // Thumbnail decrypts .rpgmvp for authenticated loopback request.
    const thumbRes = await app.request(
      `http://localhost/api/games/${game.id}/thumbnail`,
      undefined,
      { remoteAddress: "127.0.0.1" },
    );
    expect(thumbRes.status).toBe(200);
    expect(thumbRes.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await thumbRes.arrayBuffer())).toEqual(pngBytes);

    // HEAD probe and 404 do NOT update lastPlayedAt.
    expect(libraryService.getGame(game.id)?.lastPlayedAt).toBeNull();
    const headRes = await app.request(
      `http://localhost/games/${game.id}/`,
      { method: "HEAD" },
      { remoteAddress: "127.0.0.1" },
    );
    expect(headRes.status).toBe(200);
    expect(libraryService.getGame(game.id)?.lastPlayedAt).toBeNull();
    expect(
      (
        await app.request(
          "http://localhost/games/missing_game_01/",
          undefined,
          { remoteAddress: "127.0.0.1" },
        )
      ).status,
    ).toBe(404);

    // Launching /games/:gameId/ via GET records lastPlayedAt.
    const launchRes = await app.request(
      `http://localhost/games/${game.id}/`,
      undefined,
      { remoteAddress: "127.0.0.1" },
    );
    expect(launchRes.status).toBe(200);
    expect(libraryService.getGame(game.id)?.lastPlayedAt).toBe(
      "2026-12-20T15:00:00.000Z",
    );
  });

  test("exposes loopback-only Game Patch API and rejects invalid schema (R0006-2, R0006-4)", async () => {
    const root = mkdtempSync(join(tmpdir(), "playhost-patch-http-"));
    tempDirs.push(root);
    const dataDir = resolveDataDir({ overrideDir: join(root, "data") });
    const gameDir = join(root, "mv-game");
    mkdirSync(join(gameDir, "js"), { recursive: true });
    mkdirSync(join(gameDir, "data"), { recursive: true });
    writeFileSync(
      join(gameDir, "index.html"),
      `<!DOCTYPE html><html><body><script src="js/main.js"></script></body></html>`,
    );
    writeFileSync(join(gameDir, "js", "rpg_core.js"), "// mv");
    writeFileSync(join(gameDir, "js", "main.js"), "// main");
    writeFileSync(
      join(gameDir, "data", "System.json"),
      JSON.stringify({ gameTitle: "Patch HTTP MV" }),
    );

    const accessService = await createAccessService({ dataDir });
    const pin = accessService.getPin();
    const libraryService = await createLibraryService({ dataDir });
    const game = await libraryService.registerByPath(gameDir);
    const gamePatchStore = createGamePatchStore({
      dataDir,
      isKnownGame: (id) => libraryService.getGame(id) !== undefined,
    });
    const deliveryService = createDeliveryService({
      libraryService,
      compatBundlePath: resolve(
        import.meta.dir,
        "..",
        "..",
        "..",
        "compat",
        "dist",
        "compat.iife.js",
      ),
      gamePatchStore,
    });
    const app = createHostApp({
      accessService,
      libraryService,
      deliveryService,
      gamePatchStore,
    });

    // Authenticate a LAN client via PIN.
    const verifyRes = await app.request(
      "http://playhost.local/api/access/verify",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      },
      { remoteAddress: "192.168.1.90" },
    );
    const cookie = verifyRes.headers.get("set-cookie")?.split(";")[0] ?? "";

    // Non-loopback client is blocked with 403 even with valid PIN cookie.
    expect(
      (
        await app.request(
          `http://playhost.local/api/games/${game.id}/patch`,
          { headers: { Cookie: cookie } },
          { remoteAddress: "192.168.1.90" },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request(
          `http://playhost.local/api/games/${game.id}/patch`,
          {
            method: "PUT",
            headers: { Cookie: cookie, "Content-Type": "application/json" },
            body: JSON.stringify({ version: 1, operations: [] }),
          },
          { remoteAddress: "192.168.1.90" },
        )
      ).status,
    ).toBe(403);

    // Loopback PUT/GET validation & round-trip.
    expect(
      (
        await app.request(
          `http://localhost/api/games/${game.id}/patch`,
          {
            method: "PUT",
            headers: { "Content-Type": "text/plain" },
            body: "bad",
          },
          { remoteAddress: "127.0.0.1" },
        )
      ).status,
    ).toBe(415);

    expect(
      (
        await app.request(
          `http://localhost/api/games/${game.id}/patch`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              version: 1,
              operations: [{ type: "unknown_op" }],
            }),
          },
          { remoteAddress: "127.0.0.1" },
        )
      ).status,
    ).toBe(400);

    const payload = {
      version: 1,
      operations: [{ type: "disable_plugin", pluginName: "BadPlugin" }],
    };
    const putRes = await app.request(
      `http://localhost/api/games/${game.id}/patch`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
      { remoteAddress: "127.0.0.1" },
    );
    expect(putRes.status).toBe(200);
    expect(putRes.headers.get("cache-control")).toBe("no-store");
    expect(await putRes.json()).toEqual({ gameId: game.id, patch: payload });

    const getRes = await app.request(
      `http://localhost/api/games/${game.id}/patch`,
      undefined,
      { remoteAddress: "127.0.0.1" },
    );
    expect(getRes.status).toBe(200);
    expect(await getRes.json()).toEqual({ gameId: game.id, patch: payload });

    // Unknown game -> 404.
    expect(
      (
        await app.request(
          "http://localhost/api/games/unknown_game_01/patch",
          undefined,
          { remoteAddress: "127.0.0.1" },
        )
      ).status,
    ).toBe(404);

    // Tampered patch.json on disk -> 500 invalid_patch on both API and game delivery.
    writeFileSync(
      join(resolveGamePatchDir(game.id, dataDir), GAME_PATCH_FILENAME),
      JSON.stringify({ version: 1, operations: [{ type: "bad_op" }] }),
      "utf8",
    );
    expect(
      (
        await app.request(
          `http://localhost/api/games/${game.id}/patch`,
          undefined,
          { remoteAddress: "127.0.0.1" },
        )
      ).status,
    ).toBe(500);
    expect(
      (
        await app.request(`http://localhost/games/${game.id}/`, undefined, {
          remoteAddress: "127.0.0.1",
        })
      ).status,
    ).toBe(500);
  });

  test("exposes loopback-only GET /api/discovery without embedding PIN or cookie in QR URLs (R0011-1, R0011-2)", async () => {
    const root = mkdtempSync(join(tmpdir(), "playhost-discovery-http-"));
    tempDirs.push(root);
    const dataDir = resolveDataDir({ overrideDir: join(root, "data") });
    const accessService = await createAccessService({ dataDir });
    const pin = accessService.getPin();
    const discoveryService = createDiscoveryService({
      getPort: () => 4567,
      getLocalHostName: () => "demo-mac",
      getLanIpv4Addresses: () => ["192.168.10.20"],
    });
    const app = createHostApp({
      accessService,
      discoveryService,
    });

    // Unauthenticated non-loopback -> 401.
    expect(
      (
        await app.request(
          "http://demo-mac.local:4567/api/discovery",
          undefined,
          {
            remoteAddress: "192.168.10.50",
          },
        )
      ).status,
    ).toBe(401);

    // Authenticated non-loopback with valid PIN cookie and spoofed forwarding header -> 403.
    const verifyRes = await app.request(
      "http://demo-mac.local:4567/api/access/verify",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      },
      { remoteAddress: "192.168.10.50" },
    );
    const cookiePair =
      (verifyRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const lanRes = await app.request(
      "http://demo-mac.local:4567/api/discovery",
      {
        headers: {
          Cookie: cookiePair,
          "X-Forwarded-For": "127.0.0.1",
        },
      },
      { remoteAddress: "192.168.10.50" },
    );
    expect(lanRes.status).toBe(403);
    expect(await lanRes.json()).toEqual({ error: "loopback_only" });

    // Loopback -> 200 with Cache-Control: no-store and QR strictly encoding bonjourUrl.
    const localRes = await app.request(
      "http://localhost/api/discovery",
      undefined,
      { remoteAddress: "127.0.0.1" },
    );
    expect(localRes.status).toBe(200);
    expect(localRes.headers.get("cache-control")).toBe("no-store");
    const body = (await localRes.json()) as {
      bonjourHost: string;
      bonjourUrl: string;
      ipUrls: string[];
      port: number;
      qr: { size: number; path: string };
      pin: string;
    };
    expect(body.bonjourHost).toBe("demo-mac.local");
    expect(body.bonjourUrl).toBe("http://demo-mac.local:4567/");
    expect(body.ipUrls).toEqual(["http://192.168.10.20:4567/"]);
    expect(body.port).toBe(4567);
    expect(body.pin).toBe(pin);
    expect(body.qr).toEqual(encodeQrCode("http://demo-mac.local:4567/"));
    for (const url of [body.bonjourUrl, ...body.ipUrls]) {
      expect(url).not.toContain(pin);
      expect(url).not.toContain("playhost_device");
      expect(url).not.toContain("?");
      expect(url).not.toContain("#");
    }

    // IPv6 loopback -> 200.
    expect(
      (
        await app.request("http://[::1]/api/discovery", undefined, {
          remoteAddress: "::1",
        })
      ).status,
    ).toBe(200);

    // Without discoveryService configured, loopback returns 503.
    const unconfiguredApp = createHostApp({ accessService });
    expect(
      (
        await unconfiguredApp.request(
          "http://localhost/api/discovery",
          undefined,
          { remoteAddress: "127.0.0.1" },
        )
      ).status,
    ).toBe(503);
  });
});
