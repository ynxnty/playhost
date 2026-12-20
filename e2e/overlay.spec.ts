import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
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

test.describe("compat/overlay return-to-library E2E (Issue #12)", () => {
  let tempRoot: string;
  let dataDir: string;
  let host: Awaited<ReturnType<typeof startTestHost>> | undefined;

  test.beforeEach(async () => {
    tempRoot = mkdtempSync(join(tmpdir(), "playhost-e2e-overlay-"));
    dataDir = join(tempRoot, "data");
    mkdirSync(dataDir, { recursive: true });
    host = await startTestHost({
      gameDir: resolve(process.cwd(), "fixtures", "mv-test-game"),
      dataDir,
    });
  });

  test.afterEach(async () => {
    await host?.stop();
    host = undefined;
    rmSync(tempRoot, { recursive: true, force: true });
  });

  test("preserves keyboard and canvas controls and returns to library on desktop", async ({
    browser,
  }) => {
    if (!host) throw new Error("Test host not started");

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

    const overlayState = await page.evaluate(() => {
      const g = globalThis as unknown as {
        document: {
          getElementById: (id: string) => {
            shadowRoot: {
              querySelector: (selector: string) => {
                hidden?: boolean;
              } | null;
            } | null;
          } | null;
        };
        getComputedStyle: (el: unknown) => {
          pointerEvents: string;
          zIndex: string;
        };
      };
      const root = g.document.getElementById("playhost-overlay-root");
      const panel = root?.shadowRoot?.querySelector(
        '[data-playhost-panel="true"]',
      );
      const rootStyle = root ? g.getComputedStyle(root) : null;
      return {
        hasRoot: Boolean(root),
        hasShadowRoot: Boolean(root?.shadowRoot),
        pointerEvents: rootStyle?.pointerEvents ?? null,
        zIndex: rootStyle?.zIndex ?? null,
        panelHidden: panel?.hidden ?? null,
      };
    });
    expect(overlayState).toEqual({
      hasRoot: true,
      hasShadowRoot: true,
      pointerEvents: "none",
      zIndex: "2147483647",
      panelHidden: true,
    });

    // Wait until Scene_Title command window is fully open before pressing Enter.
    await page.waitForFunction(
      () => {
        const w = globalThis as unknown as {
          SceneManager?: {
            _scene?: {
              _commandWindow?: { active?: boolean; openness?: number };
            };
          };
        };
        const cmd = w.SceneManager?._scene?._commandWindow;
        return Boolean(cmd?.active && (cmd.openness ?? 0) >= 255);
      },
      undefined,
      { timeout: 10_000 },
    );

    // Keyboard input still drives RPG Maker MV (hold Enter briefly so frame-polled Input detects it -> Scene_Map).
    await page.keyboard.down("Enter");
    await page.waitForTimeout(150);
    await page.keyboard.up("Enter");
    await page.waitForFunction(
      () => {
        const w = globalThis as unknown as {
          SceneManager?: { _scene?: object };
          Scene_Map?: new () => object;
        };
        return Boolean(
          w.SceneManager?._scene &&
            w.Scene_Map &&
            w.SceneManager._scene instanceof w.Scene_Map,
        );
      },
      undefined,
      { timeout: 15_000 },
    );

    // Record game TouchInput trigger count before clicking the overlay toggle.
    await page.evaluate(() => {
      const w = globalThis as unknown as {
        TouchInput: { _onTrigger: (...args: unknown[]) => unknown };
        __TRIGGER_COUNT__: number;
      };
      w.__TRIGGER_COUNT__ = 0;
      const orig = w.TouchInput._onTrigger.bind(w.TouchInput);
      w.TouchInput._onTrigger = (...args: unknown[]) => {
        w.__TRIGGER_COUNT__ += 1;
        return orig(...args);
      };
    });

    const toggle = page.locator(
      '#playhost-overlay-root button[data-playhost-action="toggle"]',
    );
    const panel = page.locator(
      '#playhost-overlay-root [data-playhost-panel="true"]',
    );
    const closeBtn = page.locator(
      '#playhost-overlay-root button[data-playhost-action="close"]',
    );
    const returnBtn = page.locator(
      '#playhost-overlay-root button[data-playhost-action="return-library"]',
    );

    await toggle.click();
    await expect(panel).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");

    // Escape closes the menu immediately after opening while focus remains on toggle.
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");

    await toggle.click();
    await expect(panel).toBeVisible();
    const triggersAfterToggle = await page.evaluate(
      () =>
        (globalThis as unknown as { __TRIGGER_COUNT__: number })
          .__TRIGGER_COUNT__,
    );
    expect(triggersAfterToggle).toBe(0);

    await closeBtn.click();
    await expect(panel).toBeHidden();
    const activeInsideOverlay = await page.evaluate(() => {
      const g = globalThis as unknown as {
        document: { activeElement: { id?: string } | null };
      };
      return g.document.activeElement?.id === "playhost-overlay-root";
    });
    expect(activeInsideOverlay).toBe(false);

    // Canvas clicks still reach RPG Maker MV after closing the overlay.
    await page.mouse.click(408, 312);
    const triggersAfterClose = await page.evaluate(
      () =>
        (globalThis as unknown as { __TRIGGER_COUNT__: number })
          .__TRIGGER_COUNT__,
    );
    expect(triggersAfterClose).toBeGreaterThanOrEqual(1);

    await toggle.click();
    await expect(panel).toBeVisible();
    await returnBtn.click();
    await page.waitForURL(`${host.info.url}/`);
    await expect(page.locator("#playhost-library-placeholder")).toBeVisible();
    expect(errors).toEqual([]);

    await ctx.close();
  });

  test("works with touch input on an iPad-sized viewport without triggering canvas clicks", async ({
    browser,
  }) => {
    if (!host) throw new Error("Test host not started");

    const ctx = await browser.newContext({
      viewport: { width: 1024, height: 768 },
      hasTouch: true,
      isMobile: true,
    });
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

    await page.evaluate(() => {
      const w = globalThis as unknown as {
        TouchInput: { _onTrigger: (...args: unknown[]) => unknown };
        __TOUCH_TRIGGERS__: number;
      };
      w.__TOUCH_TRIGGERS__ = 0;
      const orig = w.TouchInput._onTrigger.bind(w.TouchInput);
      w.TouchInput._onTrigger = (...args: unknown[]) => {
        w.__TOUCH_TRIGGERS__ += 1;
        return orig(...args);
      };
    });

    // Tapping the game canvas still reaches RPG Maker MV's TouchInput normally.
    await page.touchscreen.tap(512, 384);
    const triggersAfterCanvasTap = await page.evaluate(
      () =>
        (globalThis as unknown as { __TOUCH_TRIGGERS__: number })
          .__TOUCH_TRIGGERS__,
    );
    expect(triggersAfterCanvasTap).toBeGreaterThanOrEqual(1);

    const toggle = page.locator(
      '#playhost-overlay-root button[data-playhost-action="toggle"]',
    );
    const panel = page.locator(
      '#playhost-overlay-root [data-playhost-panel="true"]',
    );
    const returnBtn = page.locator(
      '#playhost-overlay-root button[data-playhost-action="return-library"]',
    );

    const toggleBox = await toggle.boundingBox();
    expect(toggleBox).not.toBeNull();
    expect(toggleBox?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(toggleBox?.height ?? 0).toBeGreaterThanOrEqual(44);

    const beforeOverlayTap = await page.evaluate(
      () =>
        (globalThis as unknown as { __TOUCH_TRIGGERS__: number })
          .__TOUCH_TRIGGERS__,
    );
    await toggle.tap();
    await expect(panel).toBeVisible();

    const afterOverlayTap = await page.evaluate(
      () =>
        (globalThis as unknown as { __TOUCH_TRIGGERS__: number })
          .__TOUCH_TRIGGERS__,
    );
    expect(afterOverlayTap).toBe(beforeOverlayTap);

    const closeBtn = page.locator(
      '#playhost-overlay-root button[data-playhost-action="close"]',
    );
    const returnBox = await returnBtn.boundingBox();
    const closeBox = await closeBtn.boundingBox();
    expect(returnBox?.height ?? 0).toBeGreaterThanOrEqual(43.99);
    expect(closeBox?.height ?? 0).toBeGreaterThanOrEqual(43.99);

    // Re-tapping toggle closes the panel cleanly without triggering canvas taps.
    await toggle.tap();
    await expect(panel).toBeHidden();
    await toggle.tap();
    await expect(panel).toBeVisible();

    await returnBtn.tap();
    await page.waitForURL(`${host.info.url}/`);
    await expect(page.locator("#playhost-library-placeholder")).toBeVisible();
    expect(errors).toEqual([]);

    await ctx.close();
  });
});
