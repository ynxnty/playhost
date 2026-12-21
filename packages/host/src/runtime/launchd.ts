import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import {
  expandHomePath,
  PLAYHOST_DATA_DIR_ENV,
  resolveDataDir,
} from "./data-dir";
import {
  ensureDir,
  pathExists,
  readTextFile,
  resolveCanonicalPath,
  writeTextFile,
} from "./fs";
import { validateDropFolder } from "./settings";

export const LAUNCHD_LABEL = "com.playhost.agent";

const SAFE_LAUNCHD_LABEL_PATTERN = /^[A-Za-z0-9._-]+$/;
const INVALID_XML_CONTROL_CHAR_PATTERN =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentionally rejects XML 1.0 illegal control characters
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/;

function assertSafeLaunchdLabel(label: string): string {
  if (
    label.length === 0 ||
    label.includes("..") ||
    !SAFE_LAUNCHD_LABEL_PATTERN.test(label)
  ) {
    throw new Error(`Invalid launchd label: "${label}"`);
  }
  return label;
}

export function assertValidXmlText(value: string, fieldName: string): string {
  if (INVALID_XML_CONTROL_CHAR_PATTERN.test(value)) {
    throw new Error(`${fieldName} contains invalid XML control characters`);
  }
  return value;
}

export interface LaunchctlResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type LaunchctlRunner = (args: string[]) => LaunchctlResult;

export interface LaunchAgentPlistOptions {
  binaryPath: string;
  host: string;
  port: number;
  dataDir?: string;
  dropFolder?: string;
  homeDir?: string;
  label?: string;
}

export interface InstallLaunchAgentOptions {
  binaryPath?: string;
  host: string;
  port: number;
  dataDir?: string;
  dropFolder?: string;
  plistDir?: string;
  homeDir?: string;
  label?: string;
  load?: boolean;
  platform?: NodeJS.Platform;
  uid?: number;
  runLaunchctl?: LaunchctlRunner;
}

export interface InstallLaunchAgentResult {
  label: string;
  plistPath: string;
  binaryPath: string;
  stdoutLogPath: string;
  stderrLogPath: string;
  loaded: boolean;
}

export interface UninstallLaunchAgentOptions {
  plistDir?: string;
  homeDir?: string;
  label?: string;
  load?: boolean;
  platform?: NodeJS.Platform;
  uid?: number;
  runLaunchctl?: LaunchctlRunner;
}

export interface UninstallLaunchAgentResult {
  label: string;
  plistPath: string;
  removed: boolean;
  unloaded: boolean;
}

export interface LaunchAgentStatus {
  label: string;
  plistPath: string;
  installed: boolean;
  loaded: boolean;
}

export function resolveLaunchAgentPlistPath(options?: {
  plistDir?: string;
  homeDir?: string;
  label?: string;
}): string {
  const label = assertSafeLaunchdLabel(options?.label ?? LAUNCHD_LABEL);
  const dir = options?.plistDir
    ? resolve(expandHomePath(options.plistDir, options.homeDir))
    : join(options?.homeDir ?? homedir(), "Library", "LaunchAgents");
  return join(dir, `${label}.plist`);
}

export function resolveCurrentBinaryPath(): string {
  return resolveCanonicalPath(process.execPath);
}

export function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function defaultRunLaunchctl(args: string[]): LaunchctlResult {
  try {
    const stdout = execFileSync("/bin/launchctl", args, {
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

function resolveGuiDomain(uid?: number): string {
  const resolvedUid = uid ?? process.getuid?.();
  if (resolvedUid === undefined) {
    throw new Error("Unable to determine current user UID for launchctl");
  }
  return `gui/${resolvedUid}`;
}

export function buildLaunchAgentPlistXml(
  options: LaunchAgentPlistOptions,
): string {
  const binaryPath = assertValidXmlText(
    options.binaryPath.trim(),
    "binaryPath",
  );
  if (binaryPath.length === 0) {
    throw new Error("binaryPath must not be empty");
  }
  if (!isAbsolute(binaryPath)) {
    throw new Error(`binaryPath must be absolute: "${binaryPath}"`);
  }
  const host = assertValidXmlText(options.host.trim(), "host");
  if (host.length === 0 || host.startsWith("-")) {
    throw new Error(`Invalid launchd host: "${host}"`);
  }
  if (
    !Number.isInteger(options.port) ||
    options.port < 1 ||
    options.port > 65535
  ) {
    throw new RangeError(`Invalid launchd port: ${options.port}`);
  }

  const label = assertValidXmlText(
    assertSafeLaunchdLabel(options.label ?? LAUNCHD_LABEL),
    "label",
  );
  const hasExplicitOrEnvDataDir =
    options.dataDir !== undefined ||
    process.env[PLAYHOST_DATA_DIR_ENV] !== undefined;
  const resolvedDataDir = assertValidXmlText(
    resolveDataDir(
      options.dataDir !== undefined
        ? { overrideDir: options.dataDir }
        : undefined,
    ),
    "dataDir",
  );
  const logsDir = join(resolvedDataDir, "logs");
  const stdoutLogPath = join(logsDir, "stdout.log");
  const stderrLogPath = join(logsDir, "stderr.log");

  const programArguments = [
    binaryPath,
    "serve",
    "--host",
    host,
    "--port",
    String(options.port),
  ];
  if (hasExplicitOrEnvDataDir) {
    programArguments.push("--data-dir", resolvedDataDir);
  }
  if (options.dropFolder !== undefined) {
    const resolvedDropFolder = assertValidXmlText(
      resolve(expandHomePath(options.dropFolder, options.homeDir)),
      "dropFolder",
    );
    programArguments.push("--drop-folder", resolvedDropFolder);
  }

  const argsXml = programArguments
    .map((arg) => `    <string>${escapeXml(arg)}</string>`)
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${escapeXml(label)}</string>
  <key>ProgramArguments</key>
  <array>
${argsXml}
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>StandardOutPath</key>
  <string>${escapeXml(stdoutLogPath)}</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(stderrLogPath)}</string>
</dict>
</plist>
`;
}

export async function installLaunchAgent(
  options: InstallLaunchAgentOptions,
): Promise<InstallLaunchAgentResult> {
  const label = assertSafeLaunchdLabel(options.label ?? LAUNCHD_LABEL);
  const shouldLoad = options.load ?? true;
  const platform = options.platform ?? process.platform;
  if (shouldLoad && platform !== "darwin") {
    throw new Error(
      "launchctl is only available on macOS; pass --no-load to write the plist without loading",
    );
  }

  const binaryPath = options.binaryPath
    ? resolve(expandHomePath(options.binaryPath, options.homeDir))
    : resolveCurrentBinaryPath();
  const dataDir = resolveDataDir(
    options.dataDir !== undefined
      ? { overrideDir: options.dataDir }
      : undefined,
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

  const plistPath = resolveLaunchAgentPlistPath({
    plistDir: options.plistDir,
    homeDir: options.homeDir,
    label,
  });
  const xml = buildLaunchAgentPlistXml({
    binaryPath,
    host: options.host,
    port: options.port,
    dataDir: options.dataDir !== undefined ? dataDir : undefined,
    dropFolder: resolvedDropFolder,
    homeDir: options.homeDir,
    label,
  });
  const previousPlist = await readTextFile(plistPath);
  await writeTextFile(plistPath, xml, { mode: 0o644 });

  let loaded = false;
  if (shouldLoad) {
    const runLaunchctl = options.runLaunchctl ?? defaultRunLaunchctl;
    const domain = resolveGuiDomain(options.uid);
    // Unload any prior registration first (best-effort; ignore if not loaded).
    runLaunchctl(["bootout", domain, plistPath]);
    const bootstrapResult = runLaunchctl(["bootstrap", domain, plistPath]);
    if (bootstrapResult.exitCode !== 0) {
      if (previousPlist !== null) {
        await writeTextFile(plistPath, previousPlist, { mode: 0o644 });
      } else {
        rmSync(plistPath, { force: true });
      }
      const detail =
        bootstrapResult.stderr.trim() || bootstrapResult.stdout.trim();
      throw new Error(
        `launchctl bootstrap failed (exit ${bootstrapResult.exitCode})${detail ? `: ${detail}` : ""}`,
      );
    }
    loaded = true;
  }

  return {
    label,
    plistPath,
    binaryPath,
    stdoutLogPath: join(logsDir, "stdout.log"),
    stderrLogPath: join(logsDir, "stderr.log"),
    loaded,
  };
}

export function uninstallLaunchAgent(
  options?: UninstallLaunchAgentOptions,
): UninstallLaunchAgentResult {
  const label = assertSafeLaunchdLabel(options?.label ?? LAUNCHD_LABEL);
  const shouldLoad = options?.load ?? true;
  const platform = options?.platform ?? process.platform;
  if (shouldLoad && platform !== "darwin") {
    throw new Error(
      "launchctl is only available on macOS; pass --no-load to remove the plist without unloading",
    );
  }

  const plistPath = resolveLaunchAgentPlistPath({
    plistDir: options?.plistDir,
    homeDir: options?.homeDir,
    label,
  });

  let unloaded = false;
  if (shouldLoad) {
    const runLaunchctl = options?.runLaunchctl ?? defaultRunLaunchctl;
    const domain = resolveGuiDomain(options?.uid);
    let bootoutResult = runLaunchctl(["bootout", domain, plistPath]);
    if (bootoutResult.exitCode !== 0) {
      bootoutResult = runLaunchctl(["bootout", `${domain}/${label}`]);
    }
    unloaded = bootoutResult.exitCode === 0;
  }

  const existed = pathExists(plistPath);
  if (existed) {
    rmSync(plistPath, { force: true });
  }

  return {
    label,
    plistPath,
    removed: existed,
    unloaded,
  };
}

export function getLaunchAgentStatus(options?: {
  plistDir?: string;
  homeDir?: string;
  label?: string;
  platform?: NodeJS.Platform;
  uid?: number;
  runLaunchctl?: LaunchctlRunner;
}): LaunchAgentStatus {
  const label = assertSafeLaunchdLabel(options?.label ?? LAUNCHD_LABEL);
  const plistPath = resolveLaunchAgentPlistPath({
    plistDir: options?.plistDir,
    homeDir: options?.homeDir,
    label,
  });
  const installed = pathExists(plistPath);
  const platform = options?.platform ?? process.platform;

  let loaded = false;
  if (platform === "darwin") {
    const runLaunchctl = options?.runLaunchctl ?? defaultRunLaunchctl;
    const domain = resolveGuiDomain(options?.uid);
    const printResult = runLaunchctl(["print", `${domain}/${label}`]);
    loaded = printResult.exitCode === 0;
  }

  return {
    label,
    plistPath,
    installed,
    loaded,
  };
}
