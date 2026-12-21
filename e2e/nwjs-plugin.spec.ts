import { spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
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

function listAllFiles(rootDir: string, currentDir = rootDir): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    const full = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listAllFiles(rootDir, full));
    } else {
      results.push(relative(rootDir, full).replace(/\\/g, "/"));
    }
  }
  return results.sort();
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

test.describe("compat/nwjs plugin compatibility E2E (Issue #5)", () => {
  let tempRoot: string;
  let gameDir: string;
  let dataDir: string;
  let host: Awaited<ReturnType<typeof startTestHost>> | undefined;

  test.beforeEach(async () => {
    tempRoot = mkdtempSync(join(tmpdir(), "playhost-e2e-nwjs-"));
    gameDir = join(tempRoot, "game");
    dataDir = join(tempRoot, "data");
    mkdirSync(dataDir, { recursive: true });
    cpSync(resolve(process.cwd(), "fixtures", "mv-test-game"), gameDir, {
      recursive: true,
    });

    // Add a small MV plugin that calls require('fs'), require('path'), require('nw.gui'), and process.
    const pluginsDir = join(gameDir, "js", "plugins");
    mkdirSync(pluginsDir, { recursive: true });
    writeFileSync(
      join(pluginsDir, "PlayHostFsCheck.js"),
      `/*:
 * @plugindesc Verifies Node/NW.js browser replacements.
 */
(function() {
  var fs = require("fs");
  var path = require("path");
  var gui = require("nw.gui");
  var events = require("events");
  var processEventOk = false;
  var winEventOk = false;
  var emitterOk = false;
  process.on("uncaughtException", function() {});
  process.on("playhostCheck", function() { processEventOk = true; });
  process.emit("playhostCheck");
  var mainWin = gui.Window.get();
  mainWin.on("close", function() {});
  mainWin.on("playhostWin", function() { winEventOk = true; });
  mainWin.emit("playhostWin");
  var ee = new events.EventEmitter();
  ee.on("ok", function() { emitterOk = true; });
  ee.emit("ok");
  var t0 = process.hrtime();
  var tDelta = process.hrtime(t0);
  var tBig = process.hrtime.bigint();
  var hrtimeOk = Array.isArray(t0) && t0.length === 2 && Array.isArray(tDelta) && tDelta[0] >= 0 && tDelta[1] >= 0 && typeof tBig === "bigint";
  var processVersionOk = typeof process.version === "string" && process.version.length > 0;
  var mainModulePath = process.mainModule.require("path");
  var mainModuleRequireOk = mainModulePath === path;
  var bufferBase64 = Buffer.from("ok", "utf8").toString("base64");
  var base = path.dirname(process.mainModule.filename);
  var systemPath = path.join(base, "data", "System.json");
  var systemExists = fs.existsSync(systemPath);
  var systemRaw = systemExists ? fs.readFileSync(systemPath, "utf8") : "";
  var systemTitle = systemExists ? JSON.parse(systemRaw).gameTitle : null;
  var systemSize = systemExists ? fs.statSync(systemPath).size : 0;
  var missingExists = fs.existsSync(path.join(base, "data", "NoSuchFile.json"));

  fs.mkdirSync("/game/session-tmp", { recursive: true });
  fs.writeFileSync("/game/session-tmp/check.txt", "ok");
  var virtualWriteRead = fs.readFileSync("/game/session-tmp/check.txt", "utf8");
  fs.unlinkSync("/game/session-tmp/check.txt");

  var unsupportedThrew = false;
  try {
    require("child_process");
  } catch (e) {
    unsupportedThrew = String(e).indexOf("Game Patch") !== -1;
  }

  window.__FS_PLUGIN_RESULT__ = {
    systemExists: systemExists,
    systemTitle: systemTitle,
    systemSize: systemSize,
    missingExists: missingExists,
    virtualWriteRead: virtualWriteRead,
    nwWindowPresent: Boolean(gui && gui.Window && gui.Window.get()),
    processEventOk: processEventOk,
    winEventOk: winEventOk,
    emitterOk: emitterOk,
    hrtimeOk: hrtimeOk,
    processVersionOk: processVersionOk,
    mainModuleRequireOk: mainModuleRequireOk,
    bufferBase64: bufferBase64,
    unsupportedThrew: unsupportedThrew
  };
})();
`,
      "utf8",
    );
    writeFileSync(
      join(gameDir, "js", "plugins.js"),
      `var $plugins = [{"name":"PlayHostFsCheck","status":true,"description":"FS check","parameters":{}}];\n`,
      "utf8",
    );

    host = await startTestHost({ gameDir, dataDir });
  });

  test.afterEach(async () => {
    await host?.stop();
    host = undefined;
    rmSync(tempRoot, { recursive: true, force: true });
  });

  test("boots MV game with require('fs') plugin in browser and preserves host-only saves", async ({
    browser,
  }) => {
    if (!host) throw new Error("Test host not started");
    const filesBefore = listAllFiles(gameDir);

    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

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

    expect(errors).toEqual([]);

    const pluginResult = (await page.evaluate(() => {
      return (globalThis as unknown as Record<string, unknown>)
        .__FS_PLUGIN_RESULT__;
    })) as Record<string, unknown>;
    expect(pluginResult.systemExists).toBe(true);
    expect(pluginResult.systemTitle).toBe("PlayHost MV Test Game");
    expect(Number(pluginResult.systemSize)).toBeGreaterThan(100);
    expect(pluginResult.missingExists).toBe(false);
    expect(pluginResult.virtualWriteRead).toBe("ok");
    expect(pluginResult.nwWindowPresent).toBe(true);
    expect(pluginResult.processEventOk).toBe(true);
    expect(pluginResult.winEventOk).toBe(true);
    expect(pluginResult.emitterOk).toBe(true);
    expect(pluginResult.hrtimeOk).toBe(true);
    expect(pluginResult.processVersionOk).toBe(true);
    expect(pluginResult.mainModuleRequireOk).toBe(true);
    expect(pluginResult.bufferBase64).toBe("b2s=");
    expect(pluginResult.unsupportedThrew).toBe(true);

    // Even with Utils.isNwjs() === true, saves still go to the host and never touch browser storage or game folder.
    const check = await page.evaluate(async () => {
      const w = globalThis as unknown as {
        Utils: { isNwjs: () => boolean };
        StorageManager: { isLocalMode: () => boolean };
        DataManager: {
          setupNewGame: () => void;
          saveGame: (slot: number) => boolean;
        };
        localStorage: { length: number };
        indexedDB?: { databases?: () => Promise<unknown[]> };
      };
      w.DataManager.setupNewGame();
      const saved = w.DataManager.saveGame(1);
      const idbCount =
        typeof w.indexedDB?.databases === "function"
          ? (await w.indexedDB.databases()).length
          : 0;
      return {
        isNwjs: w.Utils.isNwjs(),
        isLocalMode: w.StorageManager.isLocalMode(),
        saved,
        localCount: w.localStorage.length,
        idbCount,
      };
    });
    expect(check).toEqual({
      isNwjs: true,
      isLocalMode: false,
      saved: true,
      localCount: 0,
      idbCount: 0,
    });

    expect(
      existsSync(join(dataDir, "saves", host.info.gameId, "file1.sav")),
    ).toBe(true);
    expect(listAllFiles(gameDir)).toEqual(filesBefore);

    await ctx.close();
  });
});
