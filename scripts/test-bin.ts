import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repoRoot = resolve(import.meta.dir, "..");
const binaryPath = resolve(repoRoot, "dist", "playhost");
const strippedEnv = {
  PATH: "/usr/bin:/bin",
  HOME: process.env.HOME ?? "/tmp",
};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`Binary smoke test failed: ${message}`);
  }
}

async function runSimple(args: string[]): Promise<{
  exitCode: number;
  stdout: string;
  stderr: string;
}> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(binaryPath, args, {
      env: strippedEnv,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.once("error", rejectPromise);
    child.once("close", (code) => {
      resolvePromise({ exitCode: code ?? 1, stdout, stderr });
    });
  });
}

if (!existsSync(binaryPath)) {
  throw new Error(
    `Compiled binary not found at ${binaryPath}. Run "bun run build:bin" first.`,
  );
}

const tempRoot = mkdtempSync(join(tmpdir(), "playhost-bin-test-"));
const dataDir = join(tempRoot, "data");
const dropFolder = join(tempRoot, "games");
const plistDir = join(tempRoot, "LaunchAgents");

try {
  // 1. --help runs with stripped PATH (no node/bun on PATH).
  const helpResult = await runSimple(["--help"]);
  assert(
    helpResult.exitCode === 0,
    `--help exited ${helpResult.exitCode}: ${helpResult.stderr}`,
  );
  assert(helpResult.stdout.includes("serve"), "--help missing serve");
  assert(helpResult.stdout.includes("launchd"), "--help missing launchd");

  // 2. serve runs with embedded compat & web assets and shuts down cleanly on SIGTERM.
  const child = spawn(
    binaryPath,
    [
      "serve",
      "--host",
      "127.0.0.1",
      "--port",
      "0",
      "--data-dir",
      dataDir,
      "--drop-folder",
      dropFolder,
    ],
    {
      env: strippedEnv,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  let stdout = "";
  let stderr = "";
  const started = await new Promise<{ url: string; pin: string }>(
    (resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        rejectPromise(
          new Error(
            `Timed out waiting for playhost serve.\nstderr:\n${stderr}`,
          ),
        );
      }, 10_000);
      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
        const urlMatch = stdout.match(/(http:\/\/127\.0\.0\.1:\d+)\//);
        const pinMatch = stdout.match(/^PIN:\s*(\d{6})$/m);
        if (urlMatch?.[1] && pinMatch?.[1]) {
          clearTimeout(timer);
          resolvePromise({ url: urlMatch[1], pin: pinMatch[1] });
        }
      });
      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        rejectPromise(
          new Error(
            `playhost serve exited early (${code}).\nstderr:\n${stderr}`,
          ),
        );
      });
    },
  );

  try {
    const rootRes = await fetch(`${started.url}/`);
    assert(rootRes.status === 200, `GET / returned ${rootRes.status}`);
    assert(
      (rootRes.headers.get("content-type") ?? "").includes("text/html"),
      "GET / content-type must be text/html",
    );
    const html = await rootRes.text();
    assert(html.includes('id="root"'), 'GET / HTML must contain id="root"');

    const assetMatch = html.match(/src="(\/assets\/[^"]+\.js)"/);
    assert(assetMatch?.[1], "GET / HTML must reference a hashed JS asset");
    const assetRes = await fetch(`${started.url}${assetMatch[1]}`);
    assert(
      assetRes.status === 200,
      `GET ${assetMatch[1]} returned ${assetRes.status}`,
    );
    assert(
      (assetRes.headers.get("cache-control") ?? "").includes("immutable"),
      `Hashed asset ${assetMatch[1]} must be cached immutable`,
    );

    const manifestRes = await fetch(`${started.url}/manifest.webmanifest`);
    assert(
      manifestRes.status === 200,
      `GET /manifest.webmanifest returned ${manifestRes.status}`,
    );
    const manifest = (await manifestRes.json()) as { display?: string };
    assert(
      manifest.display === "standalone",
      "manifest display must be standalone",
    );

    const compatRes = await fetch(`${started.url}/compat/compat.iife.js`);
    assert(
      compatRes.status === 200,
      `GET /compat/compat.iife.js returned ${compatRes.status}`,
    );
    assert(
      (compatRes.headers.get("content-type") ?? "").includes("javascript"),
      "compat bundle content-type must be javascript",
    );

    const faviconRes = await fetch(`${started.url}/favicon.ico`);
    assert(
      faviconRes.status === 200,
      `GET /favicon.ico returned ${faviconRes.status}`,
    );
    const touchIconRes = await fetch(
      `${started.url}/assets/apple-touch-icon.png`,
    );
    assert(
      touchIconRes.status === 200,
      `GET /assets/apple-touch-icon.png returned ${touchIconRes.status}`,
    );
    assert(
      (touchIconRes.headers.get("cache-control") ?? "").includes("no-cache"),
      "touch icon should use no-cache",
    );

    const discoveryRes = await fetch(`${started.url}/api/discovery`);
    assert(
      discoveryRes.status === 200,
      `GET /api/discovery returned ${discoveryRes.status}`,
    );
    const discovery = (await discoveryRes.json()) as {
      bonjourUrl: string;
      pin: string;
      qr: { size: number; path: string };
    };
    assert(
      discovery.bonjourUrl.includes(".local"),
      "bonjourUrl must contain .local",
    );
    assert(
      discovery.pin === started.pin,
      "discovery pin must match stdout PIN",
    );
    assert(
      discovery.qr.size > 0 && discovery.qr.path.length > 0,
      "qr data missing",
    );

    const libraryRes = await fetch(`${started.url}/api/library`);
    assert(
      libraryRes.status === 200,
      `GET /api/library returned ${libraryRes.status}`,
    );
    const library = (await libraryRes.json()) as { games: unknown[] };
    assert(
      Array.isArray(library.games) && library.games.length === 0,
      "library should start empty",
    );
  } finally {
    const exitCode = await new Promise<number | null>((resolvePromise) => {
      const killTimer = setTimeout(() => {
        if (child.exitCode === null) {
          child.kill("SIGKILL");
        }
        resolvePromise(child.exitCode);
      }, 3_000);
      child.once("exit", (code) => {
        clearTimeout(killTimer);
        resolvePromise(code);
      });
      child.kill("SIGTERM");
    });
    assert(exitCode === 0, `playhost serve SIGTERM exited with ${exitCode}`);
  }

  // 3. launchd install --no-load / status / uninstall --no-load in temp plist dir.
  const installResult = await runSimple([
    "launchd",
    "install",
    "--no-load",
    "--plist-dir",
    plistDir,
    "--data-dir",
    dataDir,
    "--port",
    "3456",
    "--binary",
    "/usr/local/bin/playhost",
  ]);
  assert(
    installResult.exitCode === 0,
    `launchd install exited ${installResult.exitCode}: ${installResult.stderr}`,
  );
  const plistPath = join(plistDir, "com.playhost.agent.plist");
  assert(existsSync(plistPath), "plist file was not created");
  const plistXml = readFileSync(plistPath, "utf8");
  assert(plistXml.includes("com.playhost.agent"), "plist missing label");
  assert(plistXml.includes("<key>RunAtLoad</key>"), "plist missing RunAtLoad");
  assert(plistXml.includes("<key>KeepAlive</key>"), "plist missing KeepAlive");
  assert(plistXml.includes("<string>serve</string>"), "plist missing serve");
  assert(plistXml.includes("<string>3456</string>"), "plist missing port 3456");

  if (process.platform === "darwin") {
    const lint = Bun.spawnSync(["/usr/bin/plutil", "-lint", plistPath], {
      stdout: "pipe",
      stderr: "pipe",
    });
    assert(
      lint.exitCode === 0,
      `plutil -lint failed: ${lint.stderr.toString()} ${lint.stdout.toString()}`,
    );
  }

  const statusResult = await runSimple([
    "launchd",
    "status",
    "--plist-dir",
    plistDir,
  ]);
  assert(
    statusResult.exitCode === 0,
    `launchd status exited ${statusResult.exitCode}`,
  );
  assert(
    statusResult.stdout.includes("installed"),
    "launchd status must report installed",
  );

  const uninstallResult = await runSimple([
    "launchd",
    "uninstall",
    "--no-load",
    "--plist-dir",
    plistDir,
  ]);
  assert(
    uninstallResult.exitCode === 0,
    `launchd uninstall exited ${uninstallResult.exitCode}`,
  );
  assert(!existsSync(plistPath), "plist file was not removed");

  console.log("Binary smoke test: PASS (stripped PATH=/usr/bin:/bin)");
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
}
