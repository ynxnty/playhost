import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";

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

async function startTestHost(options: {
  dataDir: string;
  gameDir?: string;
  skipInitialRegister?: boolean;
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
      PLAYHOST_TEST_GAME_DIR:
        options.gameDir ?? resolve(process.cwd(), "fixtures", "mv-test-game"),
      PLAYHOST_SKIP_INITIAL_REGISTER: options.skipInitialRegister ? "1" : "0",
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

test.describe("Web UI library and PIN E2E (Issue #8)", () => {
  let tempRoot: string;
  let dataDir: string;
  let host: Awaited<ReturnType<typeof startTestHost>> | undefined;

  test.beforeEach(async () => {
    tempRoot = mkdtempSync(join(tmpdir(), "playhost-e2e-web-"));
    dataDir = join(tempRoot, "data");
    mkdirSync(dataDir, { recursive: true });
    host = await startTestHost({ dataDir });
  });

  test.afterEach(async () => {
    await host?.stop();
    host = undefined;
    rmSync(tempRoot, { recursive: true, force: true });
  });

  test("opens library on iPad viewport, verifies PWA manifest with no SW/iframe, launches game, returns, and updates lastPlayedAt", async ({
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

    await page.goto(`${host.info.url}/`);
    await expect(page.locator('[data-testid="library-page"]')).toBeVisible();

    const card = page.locator(`[data-testid="game-card-${host.info.gameId}"]`);
    await expect(card).toBeVisible();
    await expect(card).toContainText("PlayHost MV Test Game");
    await expect(
      page.locator(`[data-testid="game-last-played-${host.info.gameId}"]`),
    ).toContainText("未プレイ");

    // Thumbnail image loads from host thumbnail endpoint (wait for lazy load completion).
    const thumbImg = card.locator("img");
    await expect(thumbImg).toBeVisible();
    await expect
      .poll(() =>
        thumbImg.evaluate((el) => {
          const img = el as unknown as {
            complete: boolean;
            naturalWidth: number;
          };
          return img.complete && img.naturalWidth > 0;
        }),
      )
      .toBe(true);

    // iPad touch targets on Library page meet 44px minimum height.
    const refreshBtn = page.getByRole("button", { name: "更新" });
    const launchLink = card.locator('a[href^="/games/"]');
    expect(
      (await refreshBtn.boundingBox())?.height ?? 0,
    ).toBeGreaterThanOrEqual(43.99);
    expect(
      (await launchLink.boundingBox())?.height ?? 0,
    ).toBeGreaterThanOrEqual(43.99);

    // No iframe (R0013-8) and no Service Worker (R0013-7).
    expect(await page.locator("iframe").count()).toBe(0);
    const swCount = await page.evaluate(async () => {
      const nav = (
        globalThis as unknown as {
          navigator?: {
            serviceWorker?: { getRegistrations?: () => Promise<unknown[]> };
          };
        }
      ).navigator;
      if (!nav?.serviceWorker?.getRegistrations) {
        return 0;
      }
      return (await nav.serviceWorker.getRegistrations()).length;
    });
    expect(swCount).toBe(0);

    // PWA manifest & fullscreen home-screen meta tags are present and reachable.
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      "href",
      "/manifest.webmanifest",
    );
    await expect(
      page.locator('meta[name="apple-mobile-web-app-capable"]'),
    ).toHaveAttribute("content", "yes");

    const manifestRes = await page.request.get(
      `${host.info.url}/manifest.webmanifest`,
    );
    expect(manifestRes.status()).toBe(200);
    const manifest = (await manifestRes.json()) as {
      display: string;
      icons: { src: string }[];
    };
    expect(manifest.display).toBe("standalone");
    for (const icon of manifest.icons) {
      const iconRes = await page.request.get(`${host.info.url}${icon.src}`);
      expect(iconRes.status()).toBe(200);
      expect(iconRes.headers()["cache-control"]).toBe("no-cache");
    }
    const faviconRes = await page.request.get(`${host.info.url}/favicon.ico`);
    expect(faviconRes.status()).toBe(200);
    const touchIconRes = await page.request.get(
      `${host.info.url}/assets/apple-touch-icon.png`,
    );
    expect(touchIconRes.status()).toBe(200);
    expect(touchIconRes.headers()["cache-control"]).toBe("no-cache");

    // Tap the game card launch link -> top-level navigation to /games/:gameId/.
    await card.locator('a[href^="/games/"]').tap();
    await page.waitForURL(`${host.info.url}/games/${host.info.gameId}/`);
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

    // Return to library via compat/overlay.
    await page
      .locator('#playhost-overlay-root button[data-playhost-action="toggle"]')
      .tap();
    await page
      .locator(
        '#playhost-overlay-root button[data-playhost-action="return-library"]',
      )
      .tap();
    await page.waitForURL(`${host.info.url}/`);
    await expect(page.locator('[data-testid="library-page"]')).toBeVisible();

    // lastPlayedAt has now been updated by launching the game.
    await expect(
      page.locator(`[data-testid="game-last-played-${host.info.gameId}"]`),
    ).not.toContainText("未プレイ");
    expect(errors).toEqual([]);

    await ctx.close();
  });

  test("registers a game from host-only panel and displays 行方不明 when folder disappears", async ({
    browser,
  }) => {
    if (!host) throw new Error("Test host not started");

    const extraGameDir = join(tempRoot, "extra-mv-game");
    cpSync(resolve(process.cwd(), "fixtures", "mv-test-game"), extraGameDir, {
      recursive: true,
    });

    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    await page.goto(`${host.info.url}/`);
    await expect(page.locator('[data-testid="host-panel"]')).toBeVisible();

    await page.locator("#folder-path-input").fill(extraGameDir);
    await page
      .locator('[data-testid="register-game-form"] button[type="submit"]')
      .click();
    await expect(
      page.locator('[data-testid="register-feedback-success"]'),
    ).toBeVisible();
    await expect(page.locator('[data-testid^="game-card-"]')).toHaveCount(2);

    // Delete the second game folder and restart host to trigger reconciliation.
    rmSync(extraGameDir, { recursive: true, force: true });
    await host.stop();
    host = await startTestHost({ dataDir, skipInitialRegister: true });

    await page.goto(`${host.info.url}/`);
    const missingCard = page.locator('[data-game-status="missing"]');
    await expect(missingCard).toHaveCount(1);
    await expect(missingCard).toContainText("行方不明");
    await expect(missingCard.locator("button[disabled]")).toBeVisible();

    await ctx.close();
  });

  test("shows PIN screen when unauthenticated and unlocks library via real host verify endpoint", async ({
    browser,
  }) => {
    if (!host) throw new Error("Test host not started");

    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    let forceUnauthenticated = true;

    await page.route("**/api/access/status", async (route) => {
      if (forceUnauthenticated) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ authenticated: false, isLoopback: false }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto(`${host.info.url}/`);
    await page.waitForURL(`${host.info.url}/pin`);
    await expect(page.locator('[data-testid="pin-page"]')).toBeVisible();

    const wrongPin = host.info.pin === "000000" ? "111111" : "000000";
    await page.locator("#pin-input").fill(wrongPin);
    await page.locator('button[type="submit"]').click();
    await expect(page.locator('[data-testid="pin-error"]')).toContainText(
      "PIN が正しくありません",
    );

    forceUnauthenticated = false;
    await page.locator("#pin-input").fill(host.info.pin);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL(`${host.info.url}/`);
    await expect(page.locator('[data-testid="library-page"]')).toBeVisible();

    await ctx.close();
  });
});
