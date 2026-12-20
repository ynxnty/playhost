import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";

interface TestHostInfo {
  url: string;
  gameId: string;
  pin: string;
  dataDir: string;
}

function resolveBunBinary(): string {
  const homeBun = join(homedir(), ".bun", "bin", "bun");
  if (existsSync(homeBun)) {
    return homeBun;
  }
  return "bun";
}

async function startTestHost(): Promise<{
  info: TestHostInfo;
  stop: () => Promise<void>;
}> {
  const tempDataDir = mkdtempSync(join(tmpdir(), "playhost-e2e-data-"));
  const bunBin = resolveBunBinary();
  const hostScript = resolve(process.cwd(), "e2e", "start-test-host.ts");
  const child = spawn(bunBin, [hostScript], {
    env: {
      ...process.env,
      PLAYHOST_DATA_DIR: tempDataDir,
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
          const line = stdout.slice(0, newlineIdx).trim();
          try {
            resolvePromise(JSON.parse(line) as TestHostInfo);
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
    rmSync(tempDataDir, { recursive: true, force: true });
  };

  return { info, stop };
}

async function waitForTitleScene(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const w = globalThis as unknown as {
        SceneManager?: { _scene?: { constructor?: { name?: string } } };
        Scene_Title?: unknown;
        DataManager?: { isDatabaseLoaded?: () => boolean };
      };
      return Boolean(
        w.SceneManager?._scene &&
          w.Scene_Title &&
          w.SceneManager._scene instanceof
            (w.Scene_Title as new () => object) &&
          w.DataManager?.isDatabaseLoaded?.(),
      );
    },
    undefined,
    { timeout: 15_000 },
  );
}

async function assertZeroBrowserStorage(page: Page): Promise<void> {
  const storage = await page.evaluate(async () => {
    const w = globalThis as unknown as {
      localStorage: { length: number };
      indexedDB?: { databases?: () => Promise<unknown[]> };
    };
    const localCount = w.localStorage.length;
    let idbCount = 0;
    if (typeof w.indexedDB?.databases === "function") {
      const dbs = await w.indexedDB.databases();
      idbCount = dbs.length;
    }
    return { localCount, idbCount };
  });
  expect(storage.localCount).toBe(0);
  expect(storage.idbCount).toBe(0);
}

test.describe("host save-data sync (R0003-1, R0003-3)", () => {
  let host: Awaited<ReturnType<typeof startTestHost>> | undefined;

  test.beforeEach(async () => {
    host = await startTestHost();
  });

  test.afterEach(async () => {
    await host?.stop();
    host = undefined;
  });

  test("saves in one context, loads identically in a new context, and writes zero browser storage", async ({
    browser,
  }) => {
    if (!host) throw new Error("Test host not started");
    const gameUrl = `${host.info.url}/games/${host.info.gameId}/`;

    // Context A: boot -> New Game -> mutate state -> save slot 1.
    const ctxA = await browser.newContext();
    const pageA = await ctxA.newPage();
    const errorsA: string[] = [];
    pageA.on("pageerror", (err) => errorsA.push(err.message));

    await pageA.goto(gameUrl);
    await waitForTitleScene(pageA);

    const compatApplied = await pageA.evaluate(() => {
      const w = globalThis as unknown as Record<string, unknown>;
      return w.__PLAYHOST_COMPAT_APPLIED__;
    });
    expect(compatApplied).toBeTruthy();

    const saveOk = await pageA.evaluate(() => {
      const w = globalThis as unknown as {
        DataManager: {
          setupNewGame: () => void;
          saveGame: (slot: number) => boolean;
        };
        ConfigManager: {
          alwaysDash: boolean;
          save: () => void;
        };
        $gameVariables: { setValue: (id: number, value: number) => void };
        $gameParty: { gainGold: (amount: number) => void };
      };
      w.ConfigManager.alwaysDash = true;
      w.ConfigManager.save();
      w.DataManager.setupNewGame();
      w.$gameVariables.setValue(1, 4242);
      w.$gameParty.gainGold(777);
      return w.DataManager.saveGame(1);
    });
    expect(saveOk).toBe(true);
    expect(errorsA).toEqual([]);
    await assertZeroBrowserStorage(pageA);
    await ctxA.close();

    // Verify files exist strictly under host data directory.
    const savesDir = join(host.info.dataDir, "saves", host.info.gameId);
    expect(existsSync(join(savesDir, "file1.sav"))).toBe(true);
    expect(existsSync(join(savesDir, "global.sav"))).toBe(true);
    expect(existsSync(join(savesDir, "config.sav"))).toBe(true);

    // Context B: completely fresh browser context loads the exact same save and config.
    const ctxB = await browser.newContext();
    const pageB = await ctxB.newPage();
    const errorsB: string[] = [];
    pageB.on("pageerror", (err) => errorsB.push(err.message));

    await pageB.goto(gameUrl);
    await waitForTitleScene(pageB);

    const loaded = await pageB.evaluate(() => {
      const w = globalThis as unknown as {
        DataManager: {
          isAnySavefileExists: () => boolean;
          loadGame: (slot: number) => boolean;
        };
        ConfigManager: {
          alwaysDash: boolean;
          load: () => void;
        };
        $gameVariables: { value: (id: number) => number };
        $gameParty: { gold: () => number };
      };
      w.ConfigManager.load();
      const hasAny = w.DataManager.isAnySavefileExists();
      const ok = w.DataManager.loadGame(1);
      return {
        hasAny,
        ok,
        alwaysDash: w.ConfigManager.alwaysDash,
        var1: w.$gameVariables.value(1),
        gold: w.$gameParty.gold(),
      };
    });
    expect(loaded).toEqual({
      hasAny: true,
      ok: true,
      alwaysDash: true,
      var1: 4242,
      gold: 777,
    });
    expect(errorsB).toEqual([]);
    await assertZeroBrowserStorage(pageB);
    await ctxB.close();
  });

  test("fails save without falling back to browser storage when host is unreachable", async ({
    browser,
  }) => {
    if (!host) throw new Error("Test host not started");
    const gameUrl = `${host.info.url}/games/${host.info.gameId}/`;
    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    await page.goto(gameUrl);
    await waitForTitleScene(page);

    await page.route("**/api/games/*/saves**", (route) => route.abort());

    const saveOk = await page.evaluate(() => {
      const w = globalThis as unknown as {
        DataManager: {
          setupNewGame: () => void;
          saveGame: (slot: number) => boolean;
        };
        $gameVariables: { setValue: (id: number, value: number) => void };
      };
      w.DataManager.setupNewGame();
      w.$gameVariables.setValue(1, 999);
      return w.DataManager.saveGame(2);
    });
    expect(saveOk).toBe(false);
    await assertZeroBrowserStorage(page);
    await ctx.close();
  });

  test("applies last-writer-wins across concurrent contexts without locking (R0003-3)", async ({
    browser,
  }) => {
    if (!host) throw new Error("Test host not started");
    const gameUrl = `${host.info.url}/games/${host.info.gameId}/`;
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    await pageA.goto(gameUrl);
    await pageB.goto(gameUrl);
    await waitForTitleScene(pageA);
    await waitForTitleScene(pageB);

    const okA = await pageA.evaluate(() => {
      const w = globalThis as unknown as {
        DataManager: {
          setupNewGame: () => void;
          saveGame: (slot: number) => boolean;
        };
        $gameVariables: { setValue: (id: number, value: number) => void };
      };
      w.DataManager.setupNewGame();
      w.$gameVariables.setValue(1, 111);
      return w.DataManager.saveGame(1);
    });
    const okB = await pageB.evaluate(() => {
      const w = globalThis as unknown as {
        DataManager: {
          setupNewGame: () => void;
          saveGame: (slot: number) => boolean;
        };
        $gameVariables: { setValue: (id: number, value: number) => void };
      };
      w.DataManager.setupNewGame();
      w.$gameVariables.setValue(1, 222);
      return w.DataManager.saveGame(1);
    });
    expect(okA).toBe(true);
    expect(okB).toBe(true);
    await ctxA.close();
    await ctxB.close();

    const ctxC = await browser.newContext();
    const pageC = await ctxC.newPage();
    await pageC.goto(gameUrl);
    await waitForTitleScene(pageC);

    const value = await pageC.evaluate(() => {
      const w = globalThis as unknown as {
        DataManager: { loadGame: (slot: number) => boolean };
        $gameVariables: { value: (id: number) => number };
      };
      w.DataManager.loadGame(1);
      return w.$gameVariables.value(1);
    });
    expect(value).toBe(222);
    await assertZeroBrowserStorage(pageC);
    await ctxC.close();
  });
});
