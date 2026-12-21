import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CliUsageError,
  DEFAULT_HOST,
  DEFAULT_PORT,
  parseCliArgs,
  runCli,
  startPlayhostServe,
} from "./cli";

const tempDirs: string[] = [];

function makeTempDir(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `playhost-cli-${label}-`));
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

describe("playhost CLI", () => {
  test("parses help, serve, and launchd subcommands including --flag=value", () => {
    expect(parseCliArgs([])).toEqual({ command: "help" });
    expect(parseCliArgs(["--help"])).toEqual({ command: "help" });
    expect(parseCliArgs(["serve"])).toEqual({
      command: "serve",
      host: DEFAULT_HOST,
      port: DEFAULT_PORT,
    });
    expect(
      parseCliArgs([
        "serve",
        "--host=127.0.0.1",
        "--port",
        "0",
        "--data-dir",
        "/tmp/d",
        "--drop-folder=/tmp/g",
      ]),
    ).toEqual({
      command: "serve",
      host: "127.0.0.1",
      port: 0,
      dataDir: "/tmp/d",
      dropFolder: "/tmp/g",
    });

    expect(
      parseCliArgs([
        "launchd",
        "install",
        "--port",
        "4567",
        "--binary",
        "/usr/local/bin/playhost",
        "--plist-dir",
        "/tmp/plists",
        "--no-load",
      ]),
    ).toEqual({
      command: "launchd-install",
      host: DEFAULT_HOST,
      port: 4567,
      load: false,
      binaryPath: "/usr/local/bin/playhost",
      plistDir: "/tmp/plists",
    });

    expect(
      parseCliArgs([
        "launchd",
        "uninstall",
        "--plist-dir",
        "/tmp/p",
        "--no-load",
      ]),
    ).toEqual({
      command: "launchd-uninstall",
      plistDir: "/tmp/p",
      load: false,
    });

    expect(parseCliArgs(["launchd", "status", "--plist-dir=/tmp/p"])).toEqual({
      command: "launchd-status",
      plistDir: "/tmp/p",
    });

    expect(() => parseCliArgs(["unknown"])).toThrow(CliUsageError);
    expect(() => parseCliArgs(["serve", "--bogus"])).toThrow(CliUsageError);
    expect(() => parseCliArgs(["serve", "--port", "abc"])).toThrow(
      CliUsageError,
    );
    expect(() => parseCliArgs(["serve", "--port"])).toThrow(CliUsageError);
    expect(() => parseCliArgs(["launchd", "install", "--port", "0"])).toThrow(
      CliUsageError,
    );
    expect(() => parseCliArgs(["launchd", "bogus"])).toThrow(CliUsageError);
    expect(parseCliArgs(["serve", "--log-file", "/tmp/playhost.log"])).toEqual({
      command: "serve",
      host: DEFAULT_HOST,
      port: DEFAULT_PORT,
      logFile: "/tmp/playhost.log",
    });
    expect(
      parseCliArgs([
        "autostart",
        "install",
        "--port",
        "4567",
        "--show-console",
        "--no-load",
      ]),
    ).toEqual({
      command: "autostart-install",
      host: DEFAULT_HOST,
      port: 4567,
      hidden: false,
      load: false,
    });
    expect(
      parseCliArgs(["task", "install", "--xml-dir=/tmp/tasks", "--no-load"]),
    ).toEqual({
      command: "task-install",
      host: DEFAULT_HOST,
      port: DEFAULT_PORT,
      xmlDir: "/tmp/tasks",
      hidden: true,
      load: false,
    });
    expect(parseCliArgs(["task", "status", "--xml-dir", "/tmp/tasks"])).toEqual(
      {
        command: "task-status",
        xmlDir: "/tmp/tasks",
      },
    );
    expect(
      parseCliArgs([
        "task",
        "uninstall",
        "--xml-dir",
        "/tmp/tasks",
        "--no-load",
      ]),
    ).toEqual({
      command: "task-uninstall",
      xmlDir: "/tmp/tasks",
      load: false,
    });
    expect(() => parseCliArgs(["autostart", "bogus"])).toThrow(CliUsageError);
  });

  test("starts host via startPlayhostServe using embedded assets and serves all routes", async () => {
    const root = makeTempDir("serve");
    const dataDir = join(root, "data");
    const dropFolder = join(root, "games");
    const logFile = join(root, "logs", "playhost.log");
    const lines: string[] = [];
    const enc = new TextEncoder();

    const handle = await startPlayhostServe({
      host: "127.0.0.1",
      port: 0,
      dataDir,
      dropFolder,
      logFile,
      embeddedAssets: {
        compatBundle: enc.encode("/* compat */"),
        webAssets: new Map([
          ["index.html", enc.encode('<html><div id="root"></div></html>')],
          ["manifest.webmanifest", enc.encode('{"display":"standalone"}')],
        ]),
      },
      stdout: (line) => lines.push(line),
    });

    try {
      expect(handle.port).toBeGreaterThan(0);
      expect(handle.pin).toMatch(/^\d{6}$/);
      expect(lines.join("\n")).toContain(handle.bonjourUrl);
      expect(lines.join("\n")).toContain(handle.pin);
      expect(existsSync(logFile)).toBe(true);
      expect(readFileSync(logFile, "utf8")).toContain(handle.pin);

      const base = `http://127.0.0.1:${handle.port}`;
      const rootRes = await fetch(`${base}/`);
      expect(rootRes.status).toBe(200);
      expect(await rootRes.text()).toContain('id="root"');

      const compatRes = await fetch(`${base}/compat/compat.iife.js`);
      expect(compatRes.status).toBe(200);
      expect(await compatRes.text()).toBe("/* compat */");

      const discoveryRes = await fetch(`${base}/api/discovery`);
      expect(discoveryRes.status).toBe(200);
      const discoveryBody = (await discoveryRes.json()) as {
        bonjourUrl: string;
        pin: string;
      };
      expect(discoveryBody.bonjourUrl).toBe(handle.bonjourUrl);
      expect(discoveryBody.pin).toBe(handle.pin);

      const libraryRes = await fetch(`${base}/api/library`);
      expect(libraryRes.status).toBe(200);
      expect(await libraryRes.json()).toEqual({ games: [] });
    } finally {
      handle.close();
      // Calling close twice is safe.
      handle.close();
    }
  });

  test("runCli handles help, errors, and launchd lifecycle with --no-load", async () => {
    const root = makeTempDir("runcli");
    const plistDir = join(root, "plists");
    const dataDir = join(root, "data");
    const out: string[] = [];
    const err: string[] = [];

    expect(
      await runCli(["--help"], {
        stdout: (l) => out.push(l),
        stderr: (l) => err.push(l),
      }),
    ).toBe(0);
    expect(out.join("\n")).toContain("playhost serve");

    expect(
      await runCli(["invalid-cmd"], {
        stdout: (l) => out.push(l),
        stderr: (l) => err.push(l),
      }),
    ).toBe(1);
    expect(err.join("\n")).toContain("不明なコマンド");

    out.length = 0;
    expect(
      await runCli(
        [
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
        ],
        {
          stdout: (l) => out.push(l),
          stderr: (l) => err.push(l),
        },
      ),
    ).toBe(0);
    const plistPath = join(plistDir, "com.playhost.agent.plist");
    expect(existsSync(plistPath)).toBe(true);

    out.length = 0;
    expect(
      await runCli(["launchd", "status", "--plist-dir", plistDir], {
        stdout: (l) => out.push(l),
        stderr: (l) => err.push(l),
      }),
    ).toBe(0);
    expect(out.join("\n")).toContain("installed");

    expect(
      await runCli(
        ["launchd", "uninstall", "--no-load", "--plist-dir", plistDir],
        {
          stdout: (l) => out.push(l),
          stderr: (l) => err.push(l),
        },
      ),
    ).toBe(0);
    expect(existsSync(plistPath)).toBe(false);

    // Windows Task Scheduler subcommand lifecycle with --no-load.
    const xmlDir = join(root, "tasks");
    out.length = 0;
    expect(
      await runCli(
        [
          "task",
          "install",
          "--no-load",
          "--xml-dir",
          xmlDir,
          "--data-dir",
          dataDir,
          "--port",
          "3456",
          "--binary",
          "C:\\playhost\\playhost.exe",
        ],
        {
          stdout: (l) => out.push(l),
          stderr: (l) => err.push(l),
        },
      ),
    ).toBe(0);
    const xmlPath = join(xmlDir, "playhost-agent.xml");
    expect(existsSync(xmlPath)).toBe(true);

    out.length = 0;
    expect(
      await runCli(["task", "status", "--xml-dir", xmlDir], {
        stdout: (l) => out.push(l),
        stderr: (l) => err.push(l),
      }),
    ).toBe(0);
    expect(out.join("\n")).toContain("installed");

    expect(
      await runCli(["task", "uninstall", "--no-load", "--xml-dir", xmlDir], {
        stdout: (l) => out.push(l),
        stderr: (l) => err.push(l),
      }),
    ).toBe(0);
    expect(existsSync(xmlPath)).toBe(false);

    // Cross-platform autostart dispatches cleanly by platform.
    expect(
      await runCli(
        [
          "autostart",
          "install",
          "--no-load",
          "--xml-dir",
          xmlDir,
          "--data-dir",
          dataDir,
          "--binary",
          "C:\\playhost\\playhost.exe",
        ],
        {
          platform: "win32",
          stdout: (l) => out.push(l),
          stderr: (l) => err.push(l),
        },
      ),
    ).toBe(0);
    expect(existsSync(xmlPath)).toBe(true);
    expect(
      await runCli(
        ["autostart", "uninstall", "--no-load", "--xml-dir", xmlDir],
        {
          platform: "win32",
          stdout: (l) => out.push(l),
          stderr: (l) => err.push(l),
        },
      ),
    ).toBe(0);
    expect(existsSync(xmlPath)).toBe(false);

    expect(
      await runCli(
        [
          "autostart",
          "install",
          "--no-load",
          "--plist-dir",
          plistDir,
          "--data-dir",
          dataDir,
          "--binary",
          "/usr/local/bin/playhost",
        ],
        {
          platform: "darwin",
          stdout: (l) => out.push(l),
          stderr: (l) => err.push(l),
        },
      ),
    ).toBe(0);
    expect(existsSync(plistPath)).toBe(true);
    expect(
      await runCli(
        ["autostart", "uninstall", "--no-load", "--plist-dir", plistDir],
        {
          platform: "darwin",
          stdout: (l) => out.push(l),
          stderr: (l) => err.push(l),
        },
      ),
    ).toBe(0);
    expect(existsSync(plistPath)).toBe(false);

    err.length = 0;
    expect(
      await runCli(["autostart", "status"], {
        platform: "linux",
        stdout: (l) => out.push(l),
        stderr: (l) => err.push(l),
      }),
    ).toBe(1);
    expect(err.join("\n")).toContain("Windows and macOS only");
  });
});
