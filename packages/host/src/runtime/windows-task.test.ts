import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildWindowsTaskXml,
  getWindowsTaskStatus,
  installWindowsTask,
  quoteWindowsArg,
  resolveWindowsTaskXmlPath,
  type SchtasksRunner,
  uninstallWindowsTask,
  WINDOWS_TASK_NAME,
} from "./windows-task";

const tempDirs: string[] = [];

function makeTempDir(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `playhost-wintask-${label}-`));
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

describe("Windows Task Scheduler runtime helpers", () => {
  test("quotes Windows arguments and builds hidden logon Task Scheduler XML", () => {
    expect(quoteWindowsArg("serve")).toBe("serve");
    expect(quoteWindowsArg("C:\\Program Files\\App\\playhost.exe")).toBe(
      '"C:\\Program Files\\App\\playhost.exe"',
    );
    expect(quoteWindowsArg("")).toBe('""');
    expect(quoteWindowsArg('a "b" c\\')).toBe('"a \\"b\\" c\\\\"');

    const xml = buildWindowsTaskXml({
      binaryPath: "C:\\Program Files\\My & App\\playhost.exe",
      host: "0.0.0.0",
      port: 3456,
      dataDir: "  C:\\Users\\Alice\\LocalData\\Data & Logs  ",
      dropFolder: "  C:\\Games\\RPG <MV>  ",
      platform: "win32",
    });

    expect(xml).toContain(`<?xml version="1.0" encoding="UTF-16"?>`);
    expect(xml).toContain(`<URI>\\${WINDOWS_TASK_NAME}</URI>`);
    expect(xml).toContain(`<LogonTrigger>`);
    expect(xml).toContain(`<LogonType>InteractiveToken</LogonType>`);
    expect(xml).toContain(`<RunLevel>LeastPrivilege</RunLevel>`);
    expect(xml).toContain(`<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>`);
    expect(xml).toContain(`<Hidden>true</Hidden>`);
    expect(xml).toContain(
      `<Command>%SystemRoot%\\System32\\conhost.exe</Command>`,
    );
    expect(xml).toContain(`--headless`);
    expect(xml).toContain(
      `&quot;C:\\Program Files\\My &amp; App\\playhost.exe&quot;`,
    );
    expect(xml).toContain(`--log-file`);
    expect(xml).toContain(
      `C:\\Users\\Alice\\LocalData\\Data &amp; Logs\\logs\\playhost.log`,
    );
    expect(xml).toContain(`&lt;MV&gt;`);

    const visibleXml = buildWindowsTaskXml({
      binaryPath: "C:\\playhost.exe",
      host: "0.0.0.0",
      port: 3456,
      dataDir: "C:\\data",
      hidden: false,
      platform: "win32",
    });
    expect(visibleXml).toContain(`<Command>C:\\playhost.exe</Command>`);
    expect(visibleXml).toContain(`<Hidden>false</Hidden>`);

    expect(() =>
      buildWindowsTaskXml({
        binaryPath: "relative/playhost.exe",
        host: "0.0.0.0",
        port: 3456,
      }),
    ).toThrow(/absolute/);
    expect(() =>
      buildWindowsTaskXml({
        binaryPath: "C:\\playhost.exe",
        host: "--bad",
        port: 3456,
      }),
    ).toThrow();
    expect(() =>
      buildWindowsTaskXml({
        binaryPath: "C:\\playhost.exe",
        host: "0.0.0.0",
        port: 0,
      }),
    ).toThrow(RangeError);
    expect(() =>
      buildWindowsTaskXml({
        binaryPath: "C:\\playhost.exe",
        host: "0.0.0.0\u0007",
        port: 3456,
      }),
    ).toThrow(/control characters/);
    expect(() => resolveWindowsTaskXmlPath({ taskName: "../evil" })).toThrow(
      /Invalid Windows task name/,
    );
  });

  test("installs, inspects status, and uninstalls task XML with mocked schtasks", async () => {
    const root = makeTempDir("lifecycle");
    const xmlDir = join(root, "tasks");
    const dataDir = join(root, "data");
    const calls: string[][] = [];
    let isRegistered = false;

    const fakeSchtasks: SchtasksRunner = (args) => {
      calls.push(args);
      if (args[0] === "/Create") {
        isRegistered = true;
        return { exitCode: 0, stdout: "SUCCESS", stderr: "" };
      }
      if (args[0] === "/Run") {
        return { exitCode: 0, stdout: "SUCCESS", stderr: "" };
      }
      if (args[0] === "/Query") {
        return { exitCode: isRegistered ? 0 : 1, stdout: "", stderr: "" };
      }
      if (args[0] === "/End") {
        return { exitCode: isRegistered ? 0 : 1, stdout: "", stderr: "" };
      }
      if (args[0] === "/Delete") {
        const existed = isRegistered;
        isRegistered = false;
        return { exitCode: existed ? 0 : 1, stdout: "", stderr: "" };
      }
      return { exitCode: 1, stdout: "", stderr: "unexpected" };
    };

    const installed = await installWindowsTask({
      binaryPath: "C:\\playhost\\playhost.exe",
      host: "0.0.0.0",
      port: 3456,
      dataDir,
      xmlDir,
      platform: "win32",
      runSchtasks: fakeSchtasks,
    });

    expect(installed.registered).toBe(true);
    expect(existsSync(installed.xmlPath)).toBe(true);
    expect(existsSync(join(dataDir, "logs"))).toBe(true);
    const xmlBytes = readFileSync(installed.xmlPath);
    expect(xmlBytes[0]).toBe(0xff);
    expect(xmlBytes[1]).toBe(0xfe);
    expect(xmlBytes.subarray(2).toString("utf16le")).toContain(
      WINDOWS_TASK_NAME,
    );
    expect(calls).toEqual([
      ["/Create", "/TN", WINDOWS_TASK_NAME, "/XML", installed.xmlPath, "/F"],
      ["/Run", "/TN", WINDOWS_TASK_NAME],
    ]);

    expect(
      getWindowsTaskStatus({
        xmlDir,
        dataDir,
        platform: "win32",
        runSchtasks: fakeSchtasks,
      }),
    ).toEqual({
      taskName: WINDOWS_TASK_NAME,
      xmlPath: installed.xmlPath,
      installed: true,
      registered: true,
    });

    const removed = uninstallWindowsTask({
      xmlDir,
      dataDir,
      platform: "win32",
      runSchtasks: fakeSchtasks,
    });
    expect(removed).toEqual({
      taskName: WINDOWS_TASK_NAME,
      xmlPath: installed.xmlPath,
      removed: true,
      unregistered: true,
    });
    expect(existsSync(installed.xmlPath)).toBe(false);

    // Calling uninstall again is idempotent.
    const secondRemove = uninstallWindowsTask({
      xmlDir,
      dataDir,
      platform: "win32",
      runSchtasks: fakeSchtasks,
    });
    expect(secondRemove.removed).toBe(false);
    expect(secondRemove.unregistered).toBe(false);
  });

  test("supports --no-load on non-Windows, rejects overlapping drop folder, and rolls back on /Create failure", async () => {
    const root = makeTempDir("guards");
    const xmlDir = join(root, "tasks");
    const dataDir = join(root, "data");

    await expect(
      installWindowsTask({
        binaryPath: "/usr/local/bin/playhost",
        host: "0.0.0.0",
        port: 3456,
        dataDir,
        xmlDir,
        platform: "darwin",
        load: true,
      }),
    ).rejects.toThrow(/Windows/);

    await expect(
      installWindowsTask({
        binaryPath: "/usr/local/bin/playhost",
        host: "0.0.0.0",
        port: 3456,
        dataDir,
        dropFolder: join(dataDir, "games"),
        xmlDir,
        platform: "darwin",
        load: false,
      }),
    ).rejects.toThrow(/overlap/);

    const installed = await installWindowsTask({
      binaryPath: "/usr/local/bin/playhost",
      host: "0.0.0.0",
      port: 3456,
      dataDir,
      xmlDir,
      platform: "darwin",
      load: false,
    });
    expect(installed.registered).toBe(false);
    expect(existsSync(installed.xmlPath)).toBe(true);

    expect(
      uninstallWindowsTask({ xmlDir, dataDir, platform: "darwin", load: false })
        .removed,
    ).toBe(true);

    const failingSchtasks: SchtasksRunner = () => ({
      exitCode: 1,
      stdout: "",
      stderr: "Access denied",
    });
    await expect(
      installWindowsTask({
        binaryPath: "C:\\playhost\\playhost.exe",
        host: "0.0.0.0",
        port: 3456,
        dataDir,
        xmlDir,
        platform: "win32",
        runSchtasks: failingSchtasks,
      }),
    ).rejects.toThrow(/Access denied/);
    const xmlPath = resolveWindowsTaskXmlPath({ xmlDir });
    expect(existsSync(xmlPath)).toBe(false);

    // Restores prior XML content if /Create fails when updating an existing file.
    writeFileSync(xmlPath, "previous-xml-bytes", "utf8");
    await expect(
      installWindowsTask({
        binaryPath: "C:\\playhost\\playhost.exe",
        host: "0.0.0.0",
        port: 3456,
        dataDir,
        xmlDir,
        platform: "win32",
        runSchtasks: failingSchtasks,
      }),
    ).rejects.toThrow(/Access denied/);
    expect(readFileSync(xmlPath, "utf8")).toBe("previous-xml-bytes");
  });
});
