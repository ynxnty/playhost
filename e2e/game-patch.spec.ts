import { spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";

interface TestHostInfo {
  url: string;
  gameId: string;
  dataDir: string;
}

function resolveBunBinary(): string {
  const homeBun = join(homedir(), ".bun", "bin", "bun");
  if (existsSync(homeBun)) {
    return homeBun;
  }
  return "bun";
}

async function startTestHost(options: {
  gameDir: string;
  dataDir: string;
}): Promise<{
  info: TestHostInfo;
  stop: () => Promise<void>;
}> {
  const bunBin = resolveBunBinary();
  const hostScript = resolve(process.cwd(), "e2e", "start-test-host.ts");
  const child = spawn(bunBin, [hostScript], {
    env: {
      ...process.env,
      PLAYHOST_DATA_DIR: options.dataDir,
      PLAYHOST_TEST_GAME_DIR: options.gameDir,
      PATH: `${join(homedir(), ".bun", "bin")}:${process.env.PATH ?? ""}`,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const info = await new Promise<TestHostInfo>(
    (resolvePromise, rejectPromise) => {
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => {
        child.kill("SIGTERM");
        rejectPromise(
          new Error(
            `Timed out waiting for test host to start.\nstderr:\n${stderr}`,
          ),
        );
      }, 10_000);

      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
        const newlineIdx = stdout.indexOf("\n");
        if (newlineIdx !== -1) {
          clearTimeout(timer);
          try {
            resolvePromise(
              JSON.parse(stdout.slice(0, newlineIdx).trim()) as TestHostInfo,
            );
          } catch (err) {
            child.kill("SIGTERM");
            rejectPromise(err);
          }
        }
      });
      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        rejectPromise(
          new Error(
            `Test host exited early (code ${code}).\nstderr:\n${stderr}`,
          ),
        );
      });
    },
  );

  const stop = async (): Promise<void> => {
    if (!child.killed && child.exitCode === null) {
      await new Promise<void>((res) => {
        const killTimer = setTimeout(() => {
          if (child.exitCode === null) {
            child.kill("SIGKILL");
          }
          res();
        }, 3_000);
        child.once("exit", () => {
          clearTimeout(killTimer);
          res();
        });
        child.kill("SIGTERM");
      });
    }
  };

  return { info, stop };
}

test.describe("Game Patch 4-operation recovery E2E (Issue #11)", () => {
  let tempRoot: string;
  let gameDir: string;
  let dataDir: string;
  let host: Awaited<ReturnType<typeof startTestHost>> | undefined;

  const originalPluginsJs = `var $plugins = [
  {"name":"BrokenCrashPlugin","status":true,"description":"Crashes without disable_plugin","parameters":{}},
  {"name":"NeedsReplacePlugin","status":true,"description":"Needs replacement and params","parameters":{"mode":"broken"}}
];\n`;
  const originalCrashPlugin = `throw new Error("BrokenCrashPlugin failed without Game Patch");\n`;
  const originalReplacePlugin = `throw new Error("NeedsReplacePlugin requires replacement");\n`;

  test.beforeEach(async () => {
    tempRoot = mkdtempSync(join(tmpdir(), "playhost-e2e-patch-"));
    gameDir = join(tempRoot, "game");
    dataDir = join(tempRoot, "data");
    mkdirSync(dataDir, { recursive: true });
    cpSync(resolve(process.cwd(), "fixtures", "mv-test-game"), gameDir, {
      recursive: true,
    });
    const pluginsDir = join(gameDir, "js", "plugins");
    mkdirSync(pluginsDir, { recursive: true });
    writeFileSync(
      join(pluginsDir, "BrokenCrashPlugin.js"),
      originalCrashPlugin,
      "utf8",
    );
    writeFileSync(
      join(pluginsDir, "NeedsReplacePlugin.js"),
      originalReplacePlugin,
      "utf8",
    );
    writeFileSync(join(gameDir, "js", "plugins.js"), originalPluginsJs, "utf8");
    host = await startTestHost({ gameDir, dataDir });
  });

  test.afterEach(async () => {
    await host?.stop();
    host = undefined;
    rmSync(tempRoot, { recursive: true, force: true });
  });

  test("boots a broken MV game via all 4 Game Patch operations configured in host-only UI without touching disk", async ({
    browser,
  }) => {
    if (!host) throw new Error("Test host not started");

    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    // 1. Common Patch alone: the game crashes on BrokenCrashPlugin.
    const errorsBefore: string[] = [];
    const onErrorBefore = (err: Error) => errorsBefore.push(err.message);
    page.on("pageerror", onErrorBefore);
    await page.goto(`${host.info.url}/games/${host.info.gameId}/`);
    await expect
      .poll(() => errorsBefore.join("\n"))
      .toContain("BrokenCrashPlugin failed without Game Patch");
    page.off("pageerror", onErrorBefore);

    // 2. Configure all 4 Game Patch operations via the host-only management UI.
    await page.goto(`${host.info.url}/`);
    const manager = page.locator('[data-testid="game-patch-manager"]');
    await expect(manager).toBeVisible();

    const opTypeSelect = page.locator("#patch-op-type");
    const addButton = page.locator(
      '[data-testid="patch-op-form"] button[type="submit"]',
    );

    // Op 1: disable_plugin
    await opTypeSelect.selectOption("disable_plugin");
    await page.locator("#patch-plugin-name").fill("BrokenCrashPlugin");
    await addButton.click();

    // Op 2: set_plugin_params
    await opTypeSelect.selectOption("set_plugin_params");
    await page.locator("#patch-plugin-name").fill("NeedsReplacePlugin");
    await page.locator("#patch-param-key").fill("mode");
    await page.locator("#patch-param-value").fill("safe");
    await addButton.click();

    // Op 3: replace_plugin_file
    await opTypeSelect.selectOption("replace_plugin_file");
    await page.locator("#patch-plugin-name").fill("NeedsReplacePlugin");
    await page
      .locator("#patch-script-code")
      .fill(
        `window.__PATCH_VERIFIED__ = { mode: PluginManager.parameters("NeedsReplacePlugin").mode, injected: window.__GAME_PATCH_INJECTED__ };`,
      );
    await addButton.click();

    // Op 4: inject_script
    await opTypeSelect.selectOption("inject_script");
    await page.locator("#patch-script-label").fill("Order check");
    await page
      .locator("#patch-script-code")
      .fill(
        `window.__GAME_PATCH_INJECTED__ = window.__PLAYHOST_COMPAT_APPLIED__ ? "after-common" : "before-common";`,
      );
    await addButton.click();

    await expect(
      page.locator('[data-testid="patch-operations-list"] li'),
    ).toHaveCount(4);
    await page.locator('[data-testid="patch-save-button"]').click();
    await expect(
      page.locator('[data-testid="patch-feedback-success"]'),
    ).toBeVisible();

    // 3. With Game Patch active: zero errors and clean Scene_Title boot.
    const errorsAfter: string[] = [];
    page.on("pageerror", (err) => errorsAfter.push(err.message));
    await page.goto(`${host.info.url}/games/${host.info.gameId}/`);
    await page.waitForFunction(
      () => {
        const w = globalThis as unknown as {
          SceneManager?: { _scene?: object };
          Scene_Title?: new () => object;
          DataManager?: { isDatabaseLoaded?: () => boolean };
        };
        return Boolean(
          w.SceneManager?._scene &&
            w.Scene_Title &&
            w.SceneManager._scene instanceof w.Scene_Title &&
            w.DataManager?.isDatabaseLoaded?.(),
        );
      },
      undefined,
      { timeout: 15_000 },
    );

    expect(errorsAfter).toEqual([]);
    const verified = await page.evaluate(
      () =>
        (globalThis as unknown as { __PATCH_VERIFIED__: unknown })
          .__PATCH_VERIFIED__,
    );
    expect(verified).toEqual({
      mode: "safe",
      injected: "after-common",
    });

    // 4. Original game folder stays 100% untouched on disk.
    expect(readFileSync(join(gameDir, "js", "plugins.js"), "utf8")).toBe(
      originalPluginsJs,
    );
    expect(
      readFileSync(
        join(gameDir, "js", "plugins", "BrokenCrashPlugin.js"),
        "utf8",
      ),
    ).toBe(originalCrashPlugin);
    expect(
      readFileSync(
        join(gameDir, "js", "plugins", "NeedsReplacePlugin.js"),
        "utf8",
      ),
    ).toBe(originalReplacePlugin);

    // 5. Non-loopback (LAN player device) UI hides both host-panel and game-patch-manager.
    await page.route("**/api/access/status", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ authenticated: true, isLoopback: false }),
      });
    });
    await page.goto(`${host.info.url}/`);
    await expect(page.locator('[data-testid="library-page"]')).toBeVisible();
    await expect(page.locator('[data-testid="host-panel"]')).toHaveCount(0);
    await expect(
      page.locator('[data-testid="game-patch-manager"]'),
    ).toHaveCount(0);

    await ctx.close();
  });
});
