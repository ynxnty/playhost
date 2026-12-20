import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";

interface TestHostInfo {
  url: string;
  port: number;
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
  bonjourHost: string;
  lanIps: string[];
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
      PLAYHOST_TEST_BONJOUR_HOST: options.bonjourHost,
      PLAYHOST_TEST_LAN_IPS: options.lanIps.join(","),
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

test.describe("Discovery QR code and loopback-only E2E (Issue #10)", () => {
  let tempRoot: string;
  let dataDir: string;
  let host: Awaited<ReturnType<typeof startTestHost>> | undefined;

  test.beforeEach(async () => {
    tempRoot = mkdtempSync(join(tmpdir(), "playhost-e2e-discovery-"));
    dataDir = join(tempRoot, "data");
    mkdirSync(dataDir, { recursive: true });
    host = await startTestHost({
      dataDir,
      bonjourHost: "test-mac",
      lanIps: ["192.168.10.25"],
    });
  });

  test.afterEach(async () => {
    await host?.stop();
    host = undefined;
    rmSync(tempRoot, { recursive: true, force: true });
  });

  test("renders QR SVG, Bonjour URL without PIN/cookie, separate PIN, and IP fallback on loopback", async ({
    browser,
  }) => {
    if (!host) throw new Error("Test host not started");

    const expectedBonjourUrl = `http://test-mac.local:${host.info.port}/`;
    const expectedIpUrl = `http://192.168.10.25:${host.info.port}/`;

    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    await page.goto(`${host.info.url}/`);
    const card = page.locator('[data-testid="host-discovery-card"]');
    await expect(card).toBeVisible();

    const qrSvg = page.locator('[data-testid="discovery-qr-svg"]');
    await expect(qrSvg).toBeVisible();
    await expect(qrSvg).toHaveAttribute("data-qr-url", expectedBonjourUrl);
    const viewBox = await qrSvg.getAttribute("viewBox");
    expect(viewBox).toMatch(/^0 0 \d+ \d+$/);
    const pathData = await qrSvg.locator("path").getAttribute("d");
    expect(pathData?.startsWith("M")).toBe(true);

    const bonjourUrlText = (
      await page.locator('[data-testid="discovery-bonjour-url"]').textContent()
    )?.trim();
    expect(bonjourUrlText).toBe(expectedBonjourUrl);
    expect(bonjourUrlText).not.toContain(host.info.pin);
    expect(bonjourUrlText).not.toContain("playhost_device");
    expect(bonjourUrlText).not.toContain("?");
    expect(bonjourUrlText).not.toContain("#");

    const copyBtn = card.getByRole("button", { name: /URL をコピー/ });
    expect((await copyBtn.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(
      43.99,
    );

    await expect(page.locator('[data-testid="discovery-pin"]')).toHaveText(
      host.info.pin,
    );
    await expect(page.locator('[data-testid="discovery-ip-url"]')).toHaveText(
      expectedIpUrl,
    );

    // Following the QR URL's pathname on an iPad viewport opens the library after PIN entry.
    const qrPath = new URL(expectedBonjourUrl).pathname;
    const ipadCtx = await browser.newContext({
      viewport: { width: 1024, height: 768 },
      hasTouch: true,
      isMobile: true,
    });
    const ipadPage = await ipadCtx.newPage();
    let forceUnauthenticated = true;
    await ipadPage.route("**/api/access/status", async (route) => {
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
    await ipadPage.goto(`${host.info.url}${qrPath}`);
    await ipadPage.waitForURL(`${host.info.url}/pin`);
    await expect(ipadPage.locator('[data-testid="pin-page"]')).toBeVisible();
    await expect(ipadPage.locator("#pin-input")).toBeVisible();
    forceUnauthenticated = false;
    await ipadPage.locator("#pin-input").fill(host.info.pin);
    await ipadPage.locator('button[type="submit"]').tap();
    await ipadPage.waitForURL(`${host.info.url}/`);
    await expect(
      ipadPage.locator(`[data-testid="game-card-${host.info.gameId}"]`),
    ).toBeVisible();

    await ipadCtx.close();
    await ctx.close();
  });

  test("hides discovery QR card completely on non-loopback LAN sessions (R0011-2)", async ({
    browser,
  }) => {
    if (!host) throw new Error("Test host not started");

    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    let discoveryRequests = 0;
    page.on("request", (req) => {
      if (new URL(req.url()).pathname === "/api/discovery") {
        discoveryRequests += 1;
      }
    });
    await page.route("**/api/access/status", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ authenticated: true, isLoopback: false }),
      });
    });

    await page.goto(`${host.info.url}/`);
    await expect(page.locator('[data-testid="library-page"]')).toBeVisible();
    await expect(
      page.locator('[data-testid="host-discovery-card"]'),
    ).toHaveCount(0);
    await expect(page.locator('[data-testid="discovery-qr-svg"]')).toHaveCount(
      0,
    );
    await expect(page.locator('[data-testid="host-panel"]')).toHaveCount(0);
    expect(discoveryRequests).toBe(0);

    await ctx.close();
  });
});
