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
  buildLaunchAgentPlistXml,
  escapeXml,
  getLaunchAgentStatus,
  installLaunchAgent,
  LAUNCHD_LABEL,
  type LaunchctlRunner,
  resolveLaunchAgentPlistPath,
  uninstallLaunchAgent,
} from "./launchd";

const tempDirs: string[] = [];

function makeTempDir(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `playhost-launchd-${label}-`));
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

describe("launchd LaunchAgent runtime helpers", () => {
  test("escapes XML special characters and validates plist options", () => {
    expect(escapeXml(`a&b<c>d"e'f`)).toBe("a&amp;b&lt;c&gt;d&quot;e&apos;f");

    const root = makeTempDir("xml");
    const dataDir = join(root, "data & logs");
    const dropFolder = join(root, "games <mv>");
    const xml = buildLaunchAgentPlistXml({
      binaryPath: "/Applications/My & App/playhost",
      host: "0.0.0.0",
      port: 3456,
      dataDir,
      dropFolder,
    });

    expect(xml).toContain(`<!DOCTYPE plist PUBLIC`);
    expect(xml).toContain(`<string>${LAUNCHD_LABEL}</string>`);
    expect(xml).toContain(
      `<string>/Applications/My &amp; App/playhost</string>`,
    );
    expect(xml).toContain(`<string>serve</string>`);
    expect(xml).toContain(`<string>--port</string>\n    <string>3456</string>`);
    expect(xml).toContain(`<string>${escapeXml(dataDir)}</string>`);
    expect(xml).toContain(`<string>${escapeXml(dropFolder)}</string>`);
    expect(xml).toContain(`<key>RunAtLoad</key>\n  <true/>`);
    expect(xml).toContain(
      `<key>KeepAlive</key>\n  <dict>\n    <key>SuccessfulExit</key>\n    <false/>\n  </dict>`,
    );
    expect(xml).toContain(
      `<string>${escapeXml(join(dataDir, "logs", "stdout.log"))}</string>`,
    );

    expect(() =>
      buildLaunchAgentPlistXml({
        binaryPath: "",
        host: "0.0.0.0",
        port: 3456,
      }),
    ).toThrow();
    expect(() =>
      buildLaunchAgentPlistXml({
        binaryPath: "/usr/local/bin/playhost",
        host: "0.0.0.0",
        port: 0,
      }),
    ).toThrow(RangeError);
    expect(() =>
      buildLaunchAgentPlistXml({
        binaryPath: "/usr/local/bin/playhost",
        host: "0.0.0.0",
        port: 70000,
      }),
    ).toThrow(RangeError);
  });

  test("installs, inspects status, and uninstalls plist with mocked launchctl", async () => {
    const root = makeTempDir("lifecycle");
    const plistDir = join(root, "LaunchAgents");
    const dataDir = join(root, "data");
    const calls: string[][] = [];
    let isLoaded = false;

    const fakeLaunchctl: LaunchctlRunner = (args) => {
      calls.push(args);
      if (args[0] === "bootout") {
        const wasLoaded = isLoaded;
        isLoaded = false;
        return { exitCode: wasLoaded ? 0 : 1, stdout: "", stderr: "" };
      }
      if (args[0] === "bootstrap") {
        isLoaded = true;
        return { exitCode: 0, stdout: "", stderr: "" };
      }
      if (args[0] === "print") {
        return { exitCode: isLoaded ? 0 : 113, stdout: "", stderr: "" };
      }
      return { exitCode: 1, stdout: "", stderr: "unexpected" };
    };

    const installed = await installLaunchAgent({
      binaryPath: "/usr/local/bin/playhost",
      host: "0.0.0.0",
      port: 3456,
      dataDir,
      plistDir,
      platform: "darwin",
      uid: 501,
      runLaunchctl: fakeLaunchctl,
    });

    expect(installed.loaded).toBe(true);
    expect(installed.plistPath).toBe(resolveLaunchAgentPlistPath({ plistDir }));
    expect(existsSync(installed.plistPath)).toBe(true);
    expect(existsSync(join(dataDir, "logs"))).toBe(true);
    expect(readFileSync(installed.plistPath, "utf8")).toContain(LAUNCHD_LABEL);
    expect(calls).toEqual([
      ["bootout", "gui/501", installed.plistPath],
      ["bootstrap", "gui/501", installed.plistPath],
    ]);

    expect(
      getLaunchAgentStatus({
        plistDir,
        platform: "darwin",
        uid: 501,
        runLaunchctl: fakeLaunchctl,
      }),
    ).toEqual({
      label: LAUNCHD_LABEL,
      plistPath: installed.plistPath,
      installed: true,
      loaded: true,
    });

    const removed = uninstallLaunchAgent({
      plistDir,
      platform: "darwin",
      uid: 501,
      runLaunchctl: fakeLaunchctl,
    });
    expect(removed).toEqual({
      label: LAUNCHD_LABEL,
      plistPath: installed.plistPath,
      removed: true,
      unloaded: true,
    });
    expect(existsSync(installed.plistPath)).toBe(false);

    // Calling uninstall again is idempotent.
    const secondRemove = uninstallLaunchAgent({
      plistDir,
      platform: "darwin",
      uid: 501,
      runLaunchctl: fakeLaunchctl,
    });
    expect(secondRemove.removed).toBe(false);
    expect(secondRemove.unloaded).toBe(false);
  });

  test("supports --no-load on non-macOS and rejects loading on non-macOS", async () => {
    const root = makeTempDir("linux");
    const plistDir = join(root, "LaunchAgents");
    const dataDir = join(root, "data");

    await expect(
      installLaunchAgent({
        binaryPath: "/usr/local/bin/playhost",
        host: "0.0.0.0",
        port: 3456,
        dataDir,
        plistDir,
        platform: "linux",
        load: true,
      }),
    ).rejects.toThrow(/macOS/);

    const installed = await installLaunchAgent({
      binaryPath: "/usr/local/bin/playhost",
      host: "0.0.0.0",
      port: 3456,
      dataDir,
      plistDir,
      platform: "linux",
      load: false,
    });
    expect(installed.loaded).toBe(false);
    expect(existsSync(installed.plistPath)).toBe(true);

    expect(getLaunchAgentStatus({ plistDir, platform: "linux" })).toEqual({
      label: LAUNCHD_LABEL,
      plistPath: installed.plistPath,
      installed: true,
      loaded: false,
    });

    expect(() =>
      uninstallLaunchAgent({ plistDir, platform: "linux", load: true }),
    ).toThrow(/macOS/);

    const removed = uninstallLaunchAgent({
      plistDir,
      platform: "linux",
      load: false,
    });
    expect(removed).toEqual({
      label: LAUNCHD_LABEL,
      plistPath: installed.plistPath,
      removed: true,
      unloaded: false,
    });
  });

  test("surfaces launchctl bootstrap failures cleanly and rolls back newly written plist", async () => {
    const root = makeTempDir("bootstrap-fail");
    const plistDir = join(root, "LaunchAgents");
    const dataDir = join(root, "data");
    const failingLaunchctl: LaunchctlRunner = (args) =>
      args[0] === "bootstrap"
        ? { exitCode: 5, stdout: "", stderr: "Bootstrap failed: 5" }
        : { exitCode: 0, stdout: "", stderr: "" };

    await expect(
      installLaunchAgent({
        binaryPath: "/usr/local/bin/playhost",
        host: "0.0.0.0",
        port: 3456,
        dataDir,
        plistDir,
        platform: "darwin",
        uid: 501,
        runLaunchctl: failingLaunchctl,
      }),
    ).rejects.toThrow(/Bootstrap failed: 5/);

    expect(existsSync(resolveLaunchAgentPlistPath({ plistDir }))).toBe(false);

    // Rejects unsafe labels, overlapping drop folder, and relative binaryPath.
    expect(() =>
      resolveLaunchAgentPlistPath({ plistDir, label: "../evil" }),
    ).toThrow(/Invalid launchd label/);
    expect(() =>
      buildLaunchAgentPlistXml({
        binaryPath: "relative/playhost",
        host: "0.0.0.0",
        port: 3456,
      }),
    ).toThrow(/absolute/);
    await expect(
      installLaunchAgent({
        binaryPath: "/usr/local/bin/playhost",
        host: "0.0.0.0",
        port: 3456,
        dataDir,
        dropFolder: join(dataDir, "games"),
        plistDir,
        load: false,
      }),
    ).rejects.toThrow(/overlap/);
  });
});
