import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createLibraryService } from "../library";
import { resolveDataDir } from "../runtime";
import { COMPAT_BUNDLE_URL_PATH, createDeliveryService } from "./service";

const tempDirs: string[] = [];

function makeTempDir(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `playhost-delivery-${label}-`));
  tempDirs.push(dir);
  return realpathSync(dir);
}

function createSampleMvGame(root: string): {
  encryptedBytes: Uint8Array;
  secretFile: string;
} {
  const contentRoot = join(root, "game");
  mkdirSync(join(contentRoot, "js"), { recursive: true });
  mkdirSync(join(contentRoot, "data"), { recursive: true });
  mkdirSync(join(contentRoot, "img", "titles1"), { recursive: true });

  writeFileSync(
    join(contentRoot, "index.html"),
    `<!DOCTYPE html><html><head><title>MV</title></head><body><script src="js/main.js"></script></body></html>`,
    "utf8",
  );
  writeFileSync(join(contentRoot, "js", "rpg_core.js"), "// mv", "utf8");
  writeFileSync(join(contentRoot, "js", "main.js"), "// main", "utf8");
  writeFileSync(
    join(contentRoot, "data", "System.json"),
    JSON.stringify({ gameTitle: "Delivery MV", hasEncryptedImages: true }),
    "utf8",
  );
  const encryptedBytes = new Uint8Array([
    0x52, 0x50, 0x47, 0x4d, 0x56, 0x00, 0x00, 0x00, 0xde, 0xad, 0xbe, 0xef,
  ]);
  writeFileSync(
    join(contentRoot, "img", "titles1", "Title.rpgmvp"),
    encryptedBytes,
  );
  const secretFile = join(root, "secret.txt");
  writeFileSync(secretFile, "top-secret", "utf8");
  symlinkSync(secretFile, join(contentRoot, "escape.txt"));
  return { encryptedBytes, secretFile };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("createDeliveryService (R0001-3, R0006-3, R0012-3)", () => {
  test("serves MV index.html with common -> game patch order and exact encrypted asset bytes", async () => {
    const outer = makeTempDir("outer");
    const dataDir = resolveDataDir({ overrideDir: join(outer, "data") });
    const { encryptedBytes } = createSampleMvGame(outer);
    const libraryService = await createLibraryService({ dataDir });
    const game = await libraryService.registerByPath(join(outer, "game"));
    const compatBundlePath = resolve(
      import.meta.dir,
      "..",
      "..",
      "..",
      "compat",
      "dist",
      "compat.iife.js",
    );

    const delivery = createDeliveryService({
      libraryService,
      compatBundlePath,
      resolveGamePatchScripts: () => [
        { inlineCode: "window.__CUSTOM_PATCH__ = 1;" },
      ],
    });

    const htmlRes = await delivery.serveGameAsset(game.id, "/");
    expect(htmlRes).not.toBeNull();
    expect(htmlRes?.contentType).toBe("text/html; charset=utf-8");
    expect(htmlRes?.cacheControl).toBe("no-store");
    const html = new TextDecoder().decode(htmlRes?.body);
    expect(html.indexOf(COMPAT_BUNDLE_URL_PATH)).toBeLessThan(
      html.indexOf("window.__CUSTOM_PATCH__"),
    );
    expect(html.indexOf("window.__CUSTOM_PATCH__")).toBeLessThan(
      html.indexOf("js/main.js"),
    );

    const imgRes = await delivery.serveGameAsset(
      game.id,
      "img/titles1/Title.rpgmvp",
    );
    expect(imgRes?.contentType).toBe("application/octet-stream");
    expect(imgRes?.body).toEqual(encryptedBytes);

    // Path traversal and symlink escape return null.
    expect(await delivery.serveGameAsset(game.id, "../secret.txt")).toBeNull();
    expect(
      await delivery.serveGameAsset(game.id, "%2e%2e/secret.txt"),
    ).toBeNull();
    expect(await delivery.serveGameAsset(game.id, "escape.txt")).toBeNull();

    // Missing game returns null.
    rmSync(join(outer, "game"), { recursive: true, force: true });
    await libraryService.reconcileMissingGames();
    expect(await delivery.serveGameAsset(game.id, "/")).toBeNull();

    // Compat bundle served as static JS bytes.
    const bundle = await delivery.serveCompatBundle();
    expect(bundle).not.toBeNull();
    expect(bundle?.contentType).toBe("application/javascript; charset=utf-8");
    expect(bundle?.body.byteLength).toBeGreaterThan(0);
  });

  test("serves built web SPA index and contained static assets with proper cache headers", async () => {
    const outer = makeTempDir("web-dist");
    const dataDir = resolveDataDir({ overrideDir: join(outer, "data") });
    const webDistDir = join(outer, "web-dist");
    mkdirSync(join(webDistDir, "assets"), { recursive: true });
    writeFileSync(join(webDistDir, "index.html"), "<html>SPA</html>", "utf8");
    writeFileSync(
      join(webDistDir, "manifest.webmanifest"),
      JSON.stringify({ name: "App" }),
      "utf8",
    );
    writeFileSync(
      join(webDistDir, "assets", "app-abc12345.js"),
      "console.log(1);",
      "utf8",
    );
    writeFileSync(
      join(webDistDir, "assets", "apple-touch-icon.png"),
      "png",
      "utf8",
    );
    writeFileSync(join(webDistDir, "assets", "icon-192.png"), "png", "utf8");
    writeFileSync(join(outer, "secret.txt"), "nope", "utf8");

    const libraryService = await createLibraryService({ dataDir });
    const delivery = createDeliveryService({
      libraryService,
      compatBundlePath: join(outer, "missing.js"),
      webDistDir,
    });

    const indexAsset = await delivery.serveWebIndex();
    expect(indexAsset?.contentType).toBe("text/html; charset=utf-8");
    expect(indexAsset?.cacheControl).toBe("no-store");

    const manifest = await delivery.serveWebAsset("manifest.webmanifest");
    expect(manifest?.contentType).toBe(
      "application/manifest+json; charset=utf-8",
    );
    expect(manifest?.cacheControl).toBe("no-cache");

    const hashedJs = await delivery.serveWebAsset("assets/app-abc12345.js");
    expect(hashedJs?.contentType).toBe("application/javascript; charset=utf-8");
    expect(hashedJs?.cacheControl).toBe("public, max-age=31536000, immutable");

    const unhashedIcon = await delivery.serveWebAsset("assets/icon-192.png");
    expect(unhashedIcon?.contentType).toBe("image/png");
    expect(unhashedIcon?.cacheControl).toBe("no-cache");
    const touchIcon = await delivery.serveWebAsset(
      "assets/apple-touch-icon.png",
    );
    expect(touchIcon?.contentType).toBe("image/png");
    expect(touchIcon?.cacheControl).toBe("no-cache");

    expect(await delivery.serveWebAsset("../secret.txt")).toBeNull();
    expect(await delivery.serveWebAsset("")).toBeNull();
  });

  test("serves embedded compat and web assets safely without disk paths", async () => {
    const outer = makeTempDir("embedded");
    const dataDir = resolveDataDir({ overrideDir: join(outer, "data") });
    const libraryService = await createLibraryService({ dataDir });
    const enc = new TextEncoder();
    const delivery = createDeliveryService({
      libraryService,
      embeddedAssets: {
        compatBundle: enc.encode("/* embedded compat */"),
        webAssets: new Map<string, Uint8Array>([
          ["index.html", enc.encode("<html>Embedded SPA</html>")],
          ["manifest.webmanifest", enc.encode('{"display":"standalone"}')],
          ["assets/index-abcd1234.js", enc.encode("/* js */")],
          ["assets/index-efgh5678.css", enc.encode("body{}")],
          ["assets/apple-touch-icon.png", enc.encode("png")],
        ]),
      },
    });

    const compat = await delivery.serveCompatBundle();
    expect(compat?.contentType).toBe("application/javascript; charset=utf-8");
    expect(compat?.cacheControl).toBe("no-store");
    expect(new TextDecoder().decode(compat?.body)).toBe(
      "/* embedded compat */",
    );

    const index = await delivery.serveWebIndex();
    expect(index?.contentType).toBe("text/html; charset=utf-8");
    expect(index?.cacheControl).toBe("no-store");
    expect(new TextDecoder().decode(index?.body)).toBe(
      "<html>Embedded SPA</html>",
    );

    const manifest = await delivery.serveWebAsset("/manifest.webmanifest");
    expect(manifest?.contentType).toBe(
      "application/manifest+json; charset=utf-8",
    );
    expect(manifest?.cacheControl).toBe("no-cache");

    const js = await delivery.serveWebAsset("assets/index-abcd1234.js");
    expect(js?.cacheControl).toBe("public, max-age=31536000, immutable");
    const css = await delivery.serveWebAsset("assets/./index-efgh5678.css");
    expect(css?.cacheControl).toBe("public, max-age=31536000, immutable");
    const icon = await delivery.serveWebAsset("assets/apple-touch-icon.png");
    expect(icon?.cacheControl).toBe("no-cache");

    expect(await delivery.serveWebAsset("../index.html")).toBeNull();
    expect(await delivery.serveWebAsset("%2e%2e/index.html")).toBeNull();
    expect(await delivery.serveWebAsset("%252e%252e/index.html")).toBeNull();
    expect(await delivery.serveWebAsset("%E0%A4%A")).toBeNull();
    expect(
      await delivery.serveWebAsset("assets\\index-abcd1234.js"),
    ).toBeNull();
    expect(await delivery.serveWebAsset("assets/bad\0.js")).toBeNull();
    expect(await delivery.serveWebAsset("assets/missing.js")).toBeNull();
    expect(await delivery.serveWebAsset("")).toBeNull();
  });
});
