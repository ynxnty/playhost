import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { isAbsolute, join, resolve, win32 } from "node:path";
import {
  expandHomePath,
  PLAYHOST_DATA_DIR_ENV,
  resolveDataDir,
} from "./data-dir";
import { ensureDir, pathExists, readTextFile, writeTextFile } from "./fs";
import { escapeXml, resolveCurrentBinaryPath } from "./launchd";
import { validateDropFolder } from "./settings";

export const WINDOWS_TASK_NAME = "playhost-agent";

const SAFE_TASK_NAME_PATTERN = /^[A-Za-z0-9._-]+$/;
const INVALID_XML_CONTROL_CHAR_PATTERN =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentionally rejects XML 1.0 illegal control characters
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/;
const WINDOWS_ABSOLUTE_PATH_PATTERN = /^(?:[A-Za-z]:[\\/]|\\\\)/;

export interface SchtasksResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type SchtasksRunner = (args: string[]) => SchtasksResult;

export interface WindowsTaskXmlOptions {
  binaryPath: string;
  host: string;
  port: number;
  dataDir?: string;
  dropFolder?: string;
  homeDir?: string;
  taskName?: string;
  hidden?: boolean;
  platform?: NodeJS.Platform;
}

export interface InstallWindowsTaskOptions {
  binaryPath?: string;
  host: string;
  port: number;
  dataDir?: string;
  dropFolder?: string;
  xmlDir?: string;
  homeDir?: string;
  taskName?: string;
  hidden?: boolean;
  load?: boolean;
  platform?: NodeJS.Platform;
  runSchtasks?: SchtasksRunner;
}

export interface InstallWindowsTaskResult {
  taskName: string;
  xmlPath: string;
  binaryPath: string;
  logFilePath: string;
  registered: boolean;
}

export interface UninstallWindowsTaskOptions {
  xmlDir?: string;
  dataDir?: string;
  homeDir?: string;
  taskName?: string;
  load?: boolean;
  platform?: NodeJS.Platform;
  runSchtasks?: SchtasksRunner;
}

export interface UninstallWindowsTaskResult {
  taskName: string;
  xmlPath: string;
  removed: boolean;
  unregistered: boolean;
}

export interface WindowsTaskStatus {
  taskName: string;
  xmlPath: string;
  installed: boolean;
  registered: boolean;
}

function assertSafeTaskName(taskName: string): string {
  if (
    taskName.length === 0 ||
    taskName.includes("..") ||
    !SAFE_TASK_NAME_PATTERN.test(taskName)
  ) {
    throw new Error(`Invalid Windows task name: "${taskName}"`);
  }
  return taskName;
}

function assertValidXmlText(value: string, fieldName: string): string {
  if (INVALID_XML_CONTROL_CHAR_PATTERN.test(value)) {
    throw new Error(`${fieldName} contains invalid XML control characters`);
  }
  return value;
}

function isAbsoluteBinaryPath(targetPath: string): boolean {
  return (
    isAbsolute(targetPath) || WINDOWS_ABSOLUTE_PATH_PATTERN.test(targetPath)
  );
}

export function quoteWindowsArg(arg: string): string {
  if (arg.length === 0) {
    return '""';
  }
  if (!/[\s"]/.test(arg)) {
    return arg;
  }
  let escaped = '"';
  let backslashes = 0;
  for (const ch of arg) {
    if (ch === "\\") {
      backslashes += 1;
    } else if (ch === '"') {
      escaped += `${"\\".repeat(backslashes * 2 + 1)}"`;
      backslashes = 0;
    } else {
      escaped += `${"\\".repeat(backslashes)}${ch}`;
      backslashes = 0;
    }
  }
  escaped += `${"\\".repeat(backslashes * 2)}"`;
  return escaped;
}

export function resolveWindowsTaskXmlPath(options?: {
  xmlDir?: string;
  dataDir?: string;
  taskName?: string;
  homeDir?: string;
}): string {
  const taskName = assertSafeTaskName(options?.taskName ?? WINDOWS_TASK_NAME);
  if (options?.xmlDir) {
    const dir = resolve(expandHomePath(options.xmlDir, options.homeDir));
    return join(dir, `${taskName}.xml`);
  }
  const dataDir = resolveDataDir(
    options?.dataDir !== undefined
      ? { overrideDir: options.dataDir, homeDir: options.homeDir }
      : { homeDir: options?.homeDir },
  );
  return join(dataDir, "launch", `${taskName}.xml`);
}

function defaultRunSchtasks(args: string[]): SchtasksResult {
  try {
    const stdout = execFileSync("schtasks.exe", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { exitCode: 0, stdout, stderr: "" };
  } catch (error) {
    const err = error as {
      status?: number;
      stdout?: string | Buffer;
      stderr?: string | Buffer;
      message?: string;
    };
    return {
      exitCode: typeof err.status === "number" ? err.status : 1,
      stdout:
        typeof err.stdout === "string"
          ? err.stdout
          : (err.stdout?.toString("utf8") ?? ""),
      stderr:
        typeof err.stderr === "string"
          ? err.stderr
          : (err.stderr?.toString("utf8") ?? err.message ?? ""),
    };
  }
}

export function buildWindowsTaskXml(options: WindowsTaskXmlOptions): string {
  const binaryPath = assertValidXmlText(
    options.binaryPath.trim(),
    "binaryPath",
  );
  if (binaryPath.length === 0) {
    throw new Error("binaryPath must not be empty");
  }
  if (!isAbsoluteBinaryPath(binaryPath)) {
    throw new Error(`binaryPath must be absolute: "${binaryPath}"`);
  }
  const host = assertValidXmlText(options.host.trim(), "host");
  if (host.length === 0 || host.startsWith("-")) {
    throw new Error(`Invalid Windows task host: "${host}"`);
  }
  if (
    !Number.isInteger(options.port) ||
    options.port < 1 ||
    options.port > 65535
  ) {
    throw new RangeError(`Invalid Windows task port: ${options.port}`);
  }

  const taskName = assertValidXmlText(
    assertSafeTaskName(options.taskName ?? WINDOWS_TASK_NAME),
    "taskName",
  );
  const platform = options.platform ?? process.platform;
  const pathJoin = platform === "win32" ? win32.join : join;
  const hasExplicitOrEnvDataDir =
    options.dataDir !== undefined ||
    process.env[PLAYHOST_DATA_DIR_ENV] !== undefined;
  const resolvedDataDir = assertValidXmlText(
    options.dataDir && WINDOWS_ABSOLUTE_PATH_PATTERN.test(options.dataDir)
      ? options.dataDir
      : resolveDataDir(
          options.dataDir !== undefined
            ? {
                overrideDir: options.dataDir,
                platform,
                homeDir: options.homeDir,
              }
            : { platform, homeDir: options.homeDir },
        ),
    "dataDir",
  );
  const logFilePath = assertValidXmlText(
    pathJoin(resolvedDataDir, "logs", "playhost.log"),
    "logFilePath",
  );

  const serveArgs = [
    "serve",
    "--host",
    host,
    "--port",
    String(options.port),
    "--log-file",
    logFilePath,
  ];
  if (hasExplicitOrEnvDataDir) {
    serveArgs.push("--data-dir", resolvedDataDir);
  }
  if (options.dropFolder !== undefined) {
    const resolvedDropFolder = assertValidXmlText(
      WINDOWS_ABSOLUTE_PATH_PATTERN.test(options.dropFolder)
        ? options.dropFolder
        : resolve(expandHomePath(options.dropFolder, options.homeDir)),
      "dropFolder",
    );
    serveArgs.push("--drop-folder", resolvedDropFolder);
  }

  const hidden = options.hidden ?? true;
  const command = hidden ? "conhost.exe" : binaryPath;
  const argsString = hidden
    ? `--headless ${[binaryPath, ...serveArgs].map(quoteWindowsArg).join(" ")}`
    : serveArgs.map(quoteWindowsArg).join(" ");

  return `<?xml version="1.0" encoding="UTF-8"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <URI>\\${escapeXml(taskName)}</URI>
    <Description>playhost LAN game host autostart task</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Hidden>${hidden ? "true" : "false"}</Hidden>
    <Enabled>true</Enabled>
    <RestartOnFailure>
      <Interval>PT1M</Interval>
      <Count>3</Count>
    </RestartOnFailure>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${escapeXml(command)}</Command>
      <Arguments>${escapeXml(argsString)}</Arguments>
    </Exec>
  </Actions>
</Task>
`;
}

export async function installWindowsTask(
  options: InstallWindowsTaskOptions,
): Promise<InstallWindowsTaskResult> {
  const taskName = assertSafeTaskName(options.taskName ?? WINDOWS_TASK_NAME);
  const shouldLoad = options.load ?? true;
  const platform = options.platform ?? process.platform;
  if (shouldLoad && platform !== "win32") {
    throw new Error(
      "schtasks is only available on Windows; pass --no-load to write the task XML without registering",
    );
  }

  const binaryPath = options.binaryPath
    ? WINDOWS_ABSOLUTE_PATH_PATTERN.test(options.binaryPath)
      ? options.binaryPath
      : resolve(expandHomePath(options.binaryPath, options.homeDir))
    : resolveCurrentBinaryPath();
  const dataDir = resolveDataDir(
    options.dataDir !== undefined
      ? { overrideDir: options.dataDir, platform, homeDir: options.homeDir }
      : { platform, homeDir: options.homeDir },
  );
  const resolvedDropFolder =
    options.dropFolder !== undefined
      ? validateDropFolder(
          expandHomePath(options.dropFolder, options.homeDir),
          dataDir,
        )
      : undefined;

  const logsDir = join(dataDir, "logs");
  ensureDir(logsDir);
  const logFilePath = join(logsDir, "playhost.log");

  const xmlPath = resolveWindowsTaskXmlPath({
    xmlDir: options.xmlDir,
    dataDir: options.dataDir !== undefined ? dataDir : undefined,
    taskName,
    homeDir: options.homeDir,
  });
  const xml = buildWindowsTaskXml({
    binaryPath,
    host: options.host,
    port: options.port,
    dataDir: options.dataDir !== undefined ? dataDir : undefined,
    dropFolder: resolvedDropFolder,
    homeDir: options.homeDir,
    taskName,
    hidden: options.hidden,
    platform,
  });
  const previousXml = await readTextFile(xmlPath);
  await writeTextFile(xmlPath, xml);

  let registered = false;
  if (shouldLoad) {
    const runSchtasks = options.runSchtasks ?? defaultRunSchtasks;
    const createResult = runSchtasks([
      "/Create",
      "/TN",
      taskName,
      "/XML",
      xmlPath,
      "/F",
    ]);
    if (createResult.exitCode !== 0) {
      if (previousXml !== null) {
        await writeTextFile(xmlPath, previousXml);
      } else {
        rmSync(xmlPath, { force: true });
      }
      const detail = createResult.stderr.trim() || createResult.stdout.trim();
      throw new Error(
        `schtasks /Create failed (exit ${createResult.exitCode})${detail ? `: ${detail}` : ""}`,
      );
    }
    // Start immediately after registration (best-effort).
    runSchtasks(["/Run", "/TN", taskName]);
    registered = true;
  }

  return {
    taskName,
    xmlPath,
    binaryPath,
    logFilePath,
    registered,
  };
}

export function uninstallWindowsTask(
  options?: UninstallWindowsTaskOptions,
): UninstallWindowsTaskResult {
  const taskName = assertSafeTaskName(options?.taskName ?? WINDOWS_TASK_NAME);
  const shouldLoad = options?.load ?? true;
  const platform = options?.platform ?? process.platform;
  if (shouldLoad && platform !== "win32") {
    throw new Error(
      "schtasks is only available on Windows; pass --no-load to remove the task XML without unregistering",
    );
  }

  const xmlPath = resolveWindowsTaskXmlPath({
    xmlDir: options?.xmlDir,
    dataDir: options?.dataDir,
    taskName,
    homeDir: options?.homeDir,
  });

  let unregistered = false;
  if (shouldLoad) {
    const runSchtasks = options?.runSchtasks ?? defaultRunSchtasks;
    // Stop running instance first (best-effort).
    runSchtasks(["/End", "/TN", taskName]);
    const deleteResult = runSchtasks(["/Delete", "/TN", taskName, "/F"]);
    unregistered = deleteResult.exitCode === 0;
  }

  const existed = pathExists(xmlPath);
  if (existed) {
    rmSync(xmlPath, { force: true });
  }

  return {
    taskName,
    xmlPath,
    removed: existed,
    unregistered,
  };
}

export function getWindowsTaskStatus(options?: {
  xmlDir?: string;
  dataDir?: string;
  homeDir?: string;
  taskName?: string;
  platform?: NodeJS.Platform;
  runSchtasks?: SchtasksRunner;
}): WindowsTaskStatus {
  const taskName = assertSafeTaskName(options?.taskName ?? WINDOWS_TASK_NAME);
  const xmlPath = resolveWindowsTaskXmlPath({
    xmlDir: options?.xmlDir,
    dataDir: options?.dataDir,
    taskName,
    homeDir: options?.homeDir,
  });
  const installed = pathExists(xmlPath);
  const platform = options?.platform ?? process.platform;

  let registered = false;
  if (platform === "win32") {
    const runSchtasks = options?.runSchtasks ?? defaultRunSchtasks;
    const queryResult = runSchtasks(["/Query", "/TN", taskName]);
    registered = queryResult.exitCode === 0;
  }

  return {
    taskName,
    xmlPath,
    installed,
    registered,
  };
}
