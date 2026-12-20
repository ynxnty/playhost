import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createLibraryService } from "../library";
import { resolveDataDir, resolveGamePatchDir } from "../runtime";
import { applyPluginListPatch } from "./patch-apply";
import {
  createGamePatchStore,
  GAME_PATCH_FILENAME,
  InvalidGamePatchError,
  PatchGameNotFoundError,
} from "./patches";
import { COMPAT_BUNDLE_URL_PATH, createDeliveryService } from "./service";

const tempDirs: string[] = [];

function makeTempDir(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `playhost-patch-${label}-`));
  tempDirs.push(dir);
  return realpathSync(dir);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("GamePatchStore and application (R0006-2, R0006-3, R0006-4)", () => {
  test("stores validated patches strictly under resolveGamePatchDir and rejects unknown ops on write and load", async () => {
    const root = makeTempDir("store");
    const dataDir = resolveDataDir({ overrideDir: join(root, "data") });
    const knownId = "game_patch_01";
    const store = createGamePatchStore({
      dataDir,
      isKnownGame: (id) => id === knownId,
    });

    // Missing patch file returns empty valid config.
    expect(await store.getPatch(knownId)).toEqual({
      version: 1,
      operations: [],
    });

    await expect(store.getPatch("unknown_game_1")).rejects.toThrow(
      PatchGameNotFoundError,
    );
    await expect(
      store.savePatch(knownId, {
        version: 1,
        operations: [{ type: "delete_file", path: "data/System.json" }],
      }),
    ).rejects.toThrow(InvalidGamePatchError);

    const saved = await store.savePatch(knownId, {
      version: 1,
      operations: [
        { type: "disable_plugin", pluginName: "BadPlugin" },
        {
          type: "set_plugin_params",
          pluginName: "TargetPlugin",
          parameters: { mode: "safe" },
        },
        {
          type: "replace_plugin_file",
          pluginName: "TargetPlugin",
          code: "/* ok */",
        },
        { type: "inject_script", code: "window.__OK__ = 1;" },
      ],
    });
    expect(saved.operations).toHaveLength(4);

    const patchFile = join(
      resolveGamePatchDir(knownId, dataDir),
      GAME_PATCH_FILENAME,
    );
    expect(existsSync(patchFile)).toBe(true);
    expect(await store.getPatch(knownId)).toEqual(saved);

    // Tampered patch.json with an unknown operation is rejected on load (R0006-4).
    writeFileSync(
      patchFile,
      JSON.stringify({
        version: 1,
        operations: [{ type: "shell_exec", cmd: "id" }],
      }),
      "utf8",
    );
    await expect(store.getPatch(knownId)).rejects.toThrow(
      InvalidGamePatchError,
    );
  });

  test("applies all 4 operations at delivery time strictly after Common Patch without touching the game folder", async () => {
    const root = makeTempDir("delivery");
    const dataDir = resolveDataDir({ overrideDir: join(root, "data") });
    const gameDir = join(root, "game");
    mkdirSync(join(gameDir, "js", "plugins"), { recursive: true });
    mkdirSync(join(gameDir, "data"), { recursive: true });
    writeFileSync(
      join(gameDir, "index.html"),
      `<!DOCTYPE html><html><head><title>MV</title></head><body><script src="js/plugins.js"></script><script src="js/main.js"></script></body></html>`,
      "utf8",
    );
    writeFileSync(join(gameDir, "js", "rpg_core.js"), "// mv", "utf8");
    writeFileSync(join(gameDir, "js", "main.js"), "// main", "utf8");
    const originalPluginsJs = `var $plugins = [\n  {"name":"CrashPlugin","status":true,"description":"","parameters":{}},\n  {"name":"TargetPlugin","status":true,"description":"","parameters":{"mode":"broken","keep":"yes"}}\n];\n`;
    writeFileSync(join(gameDir, "js", "plugins.js"), originalPluginsJs, "utf8");
    const originalCrashPlugin = "throw new Error('crash');";
    writeFileSync(
      join(gameDir, "js", "plugins", "CrashPlugin.js"),
      originalCrashPlugin,
      "utf8",
    );
    const originalTargetPlugin = "throw new Error('target-broken');";
    writeFileSync(
      join(gameDir, "js", "plugins", "TargetPlugin.js"),
      originalTargetPlugin,
      "utf8",
    );
    writeFileSync(
      join(gameDir, "data", "System.json"),
      JSON.stringify({ gameTitle: "Patch Test MV" }),
      "utf8",
    );

    const libraryService = await createLibraryService({ dataDir });
    const game = await libraryService.registerByPath(gameDir);
    const gamePatchStore = createGamePatchStore({
      dataDir,
      isKnownGame: (id) => libraryService.getGame(id) !== undefined,
    });
    await gamePatchStore.savePatch(game.id, {
      version: 1,
      operations: [
        { type: "disable_plugin", pluginName: "CrashPlugin" },
        {
          type: "set_plugin_params",
          pluginName: "TargetPlugin",
          parameters: { mode: "safe" },
        },
        {
          type: "replace_plugin_file",
          pluginName: "TargetPlugin",
          code: "window.__REPLACED__ = true;",
        },
        {
          type: "inject_script",
          label: "Boot fix",
          code: "window.__INJECTED__ = true;",
        },
      ],
    });

    const delivery = createDeliveryService({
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

    // 1. inject_script appears strictly after Common Patch and before game scripts.
    const indexAsset = await delivery.serveGameAsset(game.id, "index.html");
    const html = new TextDecoder().decode(indexAsset?.body);
    expect(html.indexOf(COMPAT_BUNDLE_URL_PATH)).toBeLessThan(
      html.indexOf("window.__INJECTED__ = true;"),
    );
    expect(html.indexOf("window.__INJECTED__ = true;")).toBeLessThan(
      html.indexOf("js/plugins.js"),
    );

    // 2. disable_plugin + set_plugin_params transform js/plugins.js.
    const pluginsAsset = await delivery.serveGameAsset(
      game.id,
      "js/plugins.js",
    );
    expect(pluginsAsset?.cacheControl).toBe("no-store");
    const pluginsJs = new TextDecoder().decode(pluginsAsset?.body);
    const entries = new Function(`${pluginsJs}; return $plugins;`)() as {
      name: string;
      status: boolean;
      parameters: Record<string, string>;
    }[];
    expect(entries.find((e) => e.name === "CrashPlugin")?.status).toBe(false);
    expect(entries.find((e) => e.name === "TargetPlugin")?.parameters).toEqual({
      mode: "safe",
      keep: "yes",
    });

    // 3. replace_plugin_file serves replacement code.
    const replacedAsset = await delivery.serveGameAsset(
      game.id,
      "js/plugins/TargetPlugin.js",
    );
    expect(replacedAsset?.cacheControl).toBe("no-store");
    expect(new TextDecoder().decode(replacedAsset?.body)).toBe(
      "window.__REPLACED__ = true;",
    );

    // 4. Original game folder files stay 100% untouched on disk.
    expect(readFileSync(join(gameDir, "js", "plugins.js"), "utf8")).toBe(
      originalPluginsJs,
    );
    expect(
      readFileSync(join(gameDir, "js", "plugins", "CrashPlugin.js"), "utf8"),
    ).toBe(originalCrashPlugin);
    expect(
      readFileSync(join(gameDir, "js", "plugins", "TargetPlugin.js"), "utf8"),
    ).toBe(originalTargetPlugin);
  });

  test("applyPluginListPatch falls back safely for non-JSON plugins.js syntax", () => {
    const raw = `var $plugins = [{ name: "Foo", status: true, parameters: { a: "1" }, },]`;
    const patched = applyPluginListPatch(raw, [
      { type: "disable_plugin", pluginName: "Foo" },
      {
        type: "set_plugin_params",
        pluginName: "Foo",
        parameters: { a: "2" },
      },
      {
        type: "set_plugin_params",
        pluginName: "Foo",
        parameters: { b: "3" },
      },
    ]);
    const sandbox: { $plugins?: unknown } = {};
    new Function("globalThis", `${patched}\nglobalThis.$plugins = $plugins;`)(
      sandbox,
    );
    expect(sandbox.$plugins).toEqual([
      { name: "Foo", status: false, parameters: { a: "2", b: "3" } },
    ]);

    // Trailing JS outside `var $plugins = [...]` is preserved on JSON fast-path.
    const withTrailing = `var $plugins = [{"name":"Foo","status":true,"parameters":{}}];\nhelper();`;
    const spliced = applyPluginListPatch(withTrailing, [
      { type: "disable_plugin", pluginName: "Foo" },
    ]);
    expect(spliced).toContain("helper();");
    expect(spliced).toContain('"status": false');
  });

  test("normalizes non-canonical plugin subpaths and escapes </script> in inject_script", async () => {
    const root = makeTempDir("subpaths");
    const dataDir = resolveDataDir({ overrideDir: join(root, "data") });
    const gameDir = join(root, "game");
    mkdirSync(join(gameDir, "js", "plugins"), { recursive: true });
    mkdirSync(join(gameDir, "data"), { recursive: true });
    writeFileSync(
      join(gameDir, "index.html"),
      `<!DOCTYPE html><html><body><script src="js/main.js"></script></body></html>`,
      "utf8",
    );
    writeFileSync(join(gameDir, "js", "rpg_core.js"), "// mv", "utf8");
    writeFileSync(join(gameDir, "js", "main.js"), "// main", "utf8");
    writeFileSync(
      join(gameDir, "js", "plugins", "My Plugin.js"),
      "throw new Error('unpatched');",
      "utf8",
    );
    writeFileSync(
      join(gameDir, "data", "System.json"),
      JSON.stringify({ gameTitle: "Subpath MV" }),
      "utf8",
    );

    const libraryService = await createLibraryService({ dataDir });
    const game = await libraryService.registerByPath(gameDir);
    const gamePatchStore = createGamePatchStore({
      dataDir,
      isKnownGame: (id) => libraryService.getGame(id) !== undefined,
    });
    await gamePatchStore.savePatch(game.id, {
      version: 1,
      operations: [
        {
          type: "replace_plugin_file",
          pluginName: "My Plugin",
          code: "window.__V1__ = true;",
        },
        {
          type: "replace_plugin_file",
          pluginName: "My Plugin",
          code: "window.__V2__ = true;",
        },
        {
          type: "inject_script",
          code: 'window.__TAG__ = "</SCRIPT>";',
        },
      ],
    });

    const delivery = createDeliveryService({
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

    for (const variant of [
      "js/plugins/My%20Plugin.js",
      "js//plugins/My%20Plugin.js",
      "js/./plugins/My%20Plugin.js",
      "js%2fplugins%2fMy%20Plugin.js",
      "js/PLUGINS/My%20Plugin.js",
    ]) {
      const res = await delivery.serveGameAsset(game.id, variant);
      expect(new TextDecoder().decode(res?.body)).toBe("window.__V2__ = true;");
    }

    const html = new TextDecoder().decode(
      (await delivery.serveGameAsset(game.id, "index.html"))?.body,
    );
    expect(html).toContain('"<\\/SCRIPT>"');
  });
});
