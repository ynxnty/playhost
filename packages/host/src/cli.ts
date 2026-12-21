import { createAccessService } from "./access";
import {
  createDeliveryService,
  createGamePatchStore,
  type EmbeddedStaticAssets,
} from "./delivery";
import { createDiscoveryService } from "./discovery";
import { createHostApp } from "./http";
import { createLibraryService, startDropFolderWatcher } from "./library";
import {
  appendTextFile,
  getLaunchAgentStatus,
  getWindowsTaskStatus,
  installLaunchAgent,
  installWindowsTask,
  readHostSettings,
  resolveDataDir,
  startHostServer,
  uninstallLaunchAgent,
  uninstallWindowsTask,
  validateDropFolder,
} from "./runtime";
import { createSavesService } from "./saves";

export const DEFAULT_HOST = "0.0.0.0";
export const DEFAULT_PORT = 3456;

export class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

export type ParsedCliCommand =
  | { command: "help" }
  | {
      command: "serve";
      host: string;
      port: number;
      dataDir?: string;
      dropFolder?: string;
      logFile?: string;
    }
  | {
      command: "launchd-install";
      host: string;
      port: number;
      dataDir?: string;
      dropFolder?: string;
      binaryPath?: string;
      plistDir?: string;
      load: boolean;
    }
  | {
      command: "launchd-uninstall";
      plistDir?: string;
      load: boolean;
    }
  | {
      command: "launchd-status";
      plistDir?: string;
    }
  | {
      command: "task-install";
      host: string;
      port: number;
      dataDir?: string;
      dropFolder?: string;
      binaryPath?: string;
      xmlDir?: string;
      hidden: boolean;
      load: boolean;
    }
  | {
      command: "task-uninstall";
      xmlDir?: string;
      dataDir?: string;
      load: boolean;
    }
  | {
      command: "task-status";
      xmlDir?: string;
      dataDir?: string;
    }
  | {
      command: "autostart-install";
      host: string;
      port: number;
      dataDir?: string;
      dropFolder?: string;
      binaryPath?: string;
      plistDir?: string;
      xmlDir?: string;
      hidden: boolean;
      load: boolean;
    }
  | {
      command: "autostart-uninstall";
      plistDir?: string;
      xmlDir?: string;
      dataDir?: string;
      load: boolean;
    }
  | {
      command: "autostart-status";
      plistDir?: string;
      xmlDir?: string;
      dataDir?: string;
    };

export interface ServeHandle {
  port: number;
  hostname: string;
  bonjourUrl: string;
  ipUrls: string[];
  pin: string;
  dataDir: string;
  dropFolder: string;
  close: () => void;
}

export interface StartPlayhostServeOptions {
  host?: string;
  port?: number;
  dataDir?: string;
  dropFolder?: string;
  logFile?: string;
  compatBundlePath?: string;
  webDistDir?: string;
  embeddedAssets?: EmbeddedStaticAssets;
  stdout?: (line: string) => void;
}

export interface RunCliOptions {
  compatBundlePath?: string;
  webDistDir?: string;
  embeddedAssets?: EmbeddedStaticAssets;
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
  registerSignalHandlers?: boolean;
  platform?: NodeJS.Platform;
  onServeStarted?: (handle: ServeHandle) => void;
}

function parsePort(rawValue: string, options: { allowZero: boolean }): number {
  if (!/^\d+$/.test(rawValue)) {
    throw new CliUsageError(`ポート番号が不正です: "${rawValue}"`);
  }
  const port = Number.parseInt(rawValue, 10);
  const minPort = options.allowZero ? 0 : 1;
  if (port < minPort || port > 65535) {
    throw new CliUsageError(
      `ポート番号は ${minPort}〜65535 の範囲で指定してください: ${port}`,
    );
  }
  return port;
}

function readFlagValue(
  args: readonly string[],
  index: number,
  flag: string,
): { value: string; nextIndex: number } {
  const token = args[index] ?? "";
  const eqIdx = token.indexOf("=");
  if (eqIdx !== -1) {
    const value = token.slice(eqIdx + 1);
    if (value.length === 0) {
      throw new CliUsageError(`${flag} の値を指定してください。`);
    }
    return { value, nextIndex: index };
  }
  const next = args[index + 1];
  if (next === undefined || next.length === 0 || next.startsWith("--")) {
    throw new CliUsageError(`${flag} の値を指定してください。`);
  }
  return { value: next, nextIndex: index + 1 };
}

function flagNameOf(token: string): string {
  const eqIdx = token.indexOf("=");
  return eqIdx === -1 ? token : token.slice(0, eqIdx);
}

export function formatCliHelp(): string {
  return [
    "使い方:",
    "  playhost serve [--host <ホスト>] [--port <ポート>] [--data-dir <dir>] [--drop-folder <dir>] [--log-file <file>]",
    "  playhost autostart install [--host <ホスト>] [--port <ポート>] [--data-dir <dir>] [--drop-folder <dir>] [--binary <path>] [--show-console] [--no-load]",
    "  playhost autostart uninstall [--data-dir <dir>] [--no-load]",
    "  playhost autostart status [--data-dir <dir>]",
    "  playhost task install|uninstall|status ...     （Windows タスクスケジューラ）",
    "  playhost launchd install|uninstall|status ...  （macOS launchd）",
    "  playhost help",
    "",
    "説明:",
    `  serve                ホストを起動し、ライブラリとゲームを LAN に配信します（既定: ${DEFAULT_HOST}:${DEFAULT_PORT}）`,
    "  autostart install    OS に合わせてログイン時の自動起動を登録します（Windows: タスクスケジューラ非表示起動 / macOS: launchd）",
    "  autostart uninstall  ログイン時の自動起動を解除し、設定ファイルを削除します",
    "  autostart status     ログイン時の自動起動の登録状態を表示します",
  ].join("\n");
}

export function parseCliArgs(argv: readonly string[]): ParsedCliCommand {
  if (argv.length === 0) {
    return { command: "help" };
  }
  const first = argv[0];
  if (first === "help" || first === "-h" || first === "--help") {
    return { command: "help" };
  }

  if (first === "serve") {
    let host = DEFAULT_HOST;
    let port = DEFAULT_PORT;
    let dataDir: string | undefined;
    let dropFolder: string | undefined;
    let logFile: string | undefined;

    for (let i = 1; i < argv.length; i += 1) {
      const token = argv[i] ?? "";
      const flag = flagNameOf(token);
      if (flag === "--help" || flag === "-h") {
        return { command: "help" };
      }
      if (flag === "--host") {
        const res = readFlagValue(argv, i, flag);
        host = res.value;
        i = res.nextIndex;
        continue;
      }
      if (flag === "--port") {
        const res = readFlagValue(argv, i, flag);
        port = parsePort(res.value, { allowZero: true });
        i = res.nextIndex;
        continue;
      }
      if (flag === "--data-dir") {
        const res = readFlagValue(argv, i, flag);
        dataDir = res.value;
        i = res.nextIndex;
        continue;
      }
      if (flag === "--drop-folder") {
        const res = readFlagValue(argv, i, flag);
        dropFolder = res.value;
        i = res.nextIndex;
        continue;
      }
      if (flag === "--log-file") {
        const res = readFlagValue(argv, i, flag);
        logFile = res.value;
        i = res.nextIndex;
        continue;
      }
      throw new CliUsageError(`不明なオプションです: ${token}`);
    }

    return {
      command: "serve",
      host,
      port,
      ...(dataDir !== undefined ? { dataDir } : {}),
      ...(dropFolder !== undefined ? { dropFolder } : {}),
      ...(logFile !== undefined ? { logFile } : {}),
    };
  }

  if (first === "task" || first === "autostart") {
    const isAutostart = first === "autostart";
    const subcommand = argv[1];
    if (
      subcommand === undefined ||
      subcommand === "help" ||
      subcommand === "-h" ||
      subcommand === "--help"
    ) {
      return { command: "help" };
    }

    if (subcommand === "install") {
      let host = DEFAULT_HOST;
      let port = DEFAULT_PORT;
      let dataDir: string | undefined;
      let dropFolder: string | undefined;
      let binaryPath: string | undefined;
      let plistDir: string | undefined;
      let xmlDir: string | undefined;
      let hidden = true;
      let load = true;

      for (let i = 2; i < argv.length; i += 1) {
        const token = argv[i] ?? "";
        const flag = flagNameOf(token);
        if (flag === "--help" || flag === "-h") {
          return { command: "help" };
        }
        if (flag === "--no-load") {
          load = false;
          continue;
        }
        if (flag === "--show-console") {
          hidden = false;
          continue;
        }
        if (flag === "--host") {
          const res = readFlagValue(argv, i, flag);
          host = res.value;
          i = res.nextIndex;
          continue;
        }
        if (flag === "--port") {
          const res = readFlagValue(argv, i, flag);
          port = parsePort(res.value, { allowZero: false });
          i = res.nextIndex;
          continue;
        }
        if (flag === "--data-dir") {
          const res = readFlagValue(argv, i, flag);
          dataDir = res.value;
          i = res.nextIndex;
          continue;
        }
        if (flag === "--drop-folder") {
          const res = readFlagValue(argv, i, flag);
          dropFolder = res.value;
          i = res.nextIndex;
          continue;
        }
        if (flag === "--binary") {
          const res = readFlagValue(argv, i, flag);
          binaryPath = res.value;
          i = res.nextIndex;
          continue;
        }
        if (flag === "--xml-dir") {
          const res = readFlagValue(argv, i, flag);
          xmlDir = res.value;
          i = res.nextIndex;
          continue;
        }
        if (isAutostart && flag === "--plist-dir") {
          const res = readFlagValue(argv, i, flag);
          plistDir = res.value;
          i = res.nextIndex;
          continue;
        }
        throw new CliUsageError(`不明なオプションです: ${token}`);
      }

      if (isAutostart) {
        return {
          command: "autostart-install",
          host,
          port,
          hidden,
          load,
          ...(dataDir !== undefined ? { dataDir } : {}),
          ...(dropFolder !== undefined ? { dropFolder } : {}),
          ...(binaryPath !== undefined ? { binaryPath } : {}),
          ...(plistDir !== undefined ? { plistDir } : {}),
          ...(xmlDir !== undefined ? { xmlDir } : {}),
        };
      }
      return {
        command: "task-install",
        host,
        port,
        hidden,
        load,
        ...(dataDir !== undefined ? { dataDir } : {}),
        ...(dropFolder !== undefined ? { dropFolder } : {}),
        ...(binaryPath !== undefined ? { binaryPath } : {}),
        ...(xmlDir !== undefined ? { xmlDir } : {}),
      };
    }

    if (subcommand === "uninstall") {
      let plistDir: string | undefined;
      let xmlDir: string | undefined;
      let dataDir: string | undefined;
      let load = true;

      for (let i = 2; i < argv.length; i += 1) {
        const token = argv[i] ?? "";
        const flag = flagNameOf(token);
        if (flag === "--help" || flag === "-h") {
          return { command: "help" };
        }
        if (flag === "--no-load") {
          load = false;
          continue;
        }
        if (flag === "--xml-dir") {
          const res = readFlagValue(argv, i, flag);
          xmlDir = res.value;
          i = res.nextIndex;
          continue;
        }
        if (flag === "--data-dir") {
          const res = readFlagValue(argv, i, flag);
          dataDir = res.value;
          i = res.nextIndex;
          continue;
        }
        if (isAutostart && flag === "--plist-dir") {
          const res = readFlagValue(argv, i, flag);
          plistDir = res.value;
          i = res.nextIndex;
          continue;
        }
        throw new CliUsageError(`不明なオプションです: ${token}`);
      }

      if (isAutostart) {
        return {
          command: "autostart-uninstall",
          load,
          ...(plistDir !== undefined ? { plistDir } : {}),
          ...(xmlDir !== undefined ? { xmlDir } : {}),
          ...(dataDir !== undefined ? { dataDir } : {}),
        };
      }
      return {
        command: "task-uninstall",
        load,
        ...(xmlDir !== undefined ? { xmlDir } : {}),
        ...(dataDir !== undefined ? { dataDir } : {}),
      };
    }

    if (subcommand === "status") {
      let plistDir: string | undefined;
      let xmlDir: string | undefined;
      let dataDir: string | undefined;

      for (let i = 2; i < argv.length; i += 1) {
        const token = argv[i] ?? "";
        const flag = flagNameOf(token);
        if (flag === "--help" || flag === "-h") {
          return { command: "help" };
        }
        if (flag === "--xml-dir") {
          const res = readFlagValue(argv, i, flag);
          xmlDir = res.value;
          i = res.nextIndex;
          continue;
        }
        if (flag === "--data-dir") {
          const res = readFlagValue(argv, i, flag);
          dataDir = res.value;
          i = res.nextIndex;
          continue;
        }
        if (isAutostart && flag === "--plist-dir") {
          const res = readFlagValue(argv, i, flag);
          plistDir = res.value;
          i = res.nextIndex;
          continue;
        }
        throw new CliUsageError(`不明なオプションです: ${token}`);
      }

      if (isAutostart) {
        return {
          command: "autostart-status",
          ...(plistDir !== undefined ? { plistDir } : {}),
          ...(xmlDir !== undefined ? { xmlDir } : {}),
          ...(dataDir !== undefined ? { dataDir } : {}),
        };
      }
      return {
        command: "task-status",
        ...(xmlDir !== undefined ? { xmlDir } : {}),
        ...(dataDir !== undefined ? { dataDir } : {}),
      };
    }

    throw new CliUsageError(`不明な ${first} サブコマンドです: ${subcommand}`);
  }

  if (first === "launchd") {
    const subcommand = argv[1];
    if (
      subcommand === undefined ||
      subcommand === "help" ||
      subcommand === "-h" ||
      subcommand === "--help"
    ) {
      return { command: "help" };
    }

    if (subcommand === "install") {
      let host = DEFAULT_HOST;
      let port = DEFAULT_PORT;
      let dataDir: string | undefined;
      let dropFolder: string | undefined;
      let binaryPath: string | undefined;
      let plistDir: string | undefined;
      let load = true;

      for (let i = 2; i < argv.length; i += 1) {
        const token = argv[i] ?? "";
        const flag = flagNameOf(token);
        if (flag === "--help" || flag === "-h") {
          return { command: "help" };
        }
        if (flag === "--no-load") {
          load = false;
          continue;
        }
        if (flag === "--host") {
          const res = readFlagValue(argv, i, flag);
          host = res.value;
          i = res.nextIndex;
          continue;
        }
        if (flag === "--port") {
          const res = readFlagValue(argv, i, flag);
          port = parsePort(res.value, { allowZero: false });
          i = res.nextIndex;
          continue;
        }
        if (flag === "--data-dir") {
          const res = readFlagValue(argv, i, flag);
          dataDir = res.value;
          i = res.nextIndex;
          continue;
        }
        if (flag === "--drop-folder") {
          const res = readFlagValue(argv, i, flag);
          dropFolder = res.value;
          i = res.nextIndex;
          continue;
        }
        if (flag === "--binary") {
          const res = readFlagValue(argv, i, flag);
          binaryPath = res.value;
          i = res.nextIndex;
          continue;
        }
        if (flag === "--plist-dir") {
          const res = readFlagValue(argv, i, flag);
          plistDir = res.value;
          i = res.nextIndex;
          continue;
        }
        throw new CliUsageError(`不明なオプションです: ${token}`);
      }

      return {
        command: "launchd-install",
        host,
        port,
        load,
        ...(dataDir !== undefined ? { dataDir } : {}),
        ...(dropFolder !== undefined ? { dropFolder } : {}),
        ...(binaryPath !== undefined ? { binaryPath } : {}),
        ...(plistDir !== undefined ? { plistDir } : {}),
      };
    }

    if (subcommand === "uninstall") {
      let plistDir: string | undefined;
      let load = true;

      for (let i = 2; i < argv.length; i += 1) {
        const token = argv[i] ?? "";
        const flag = flagNameOf(token);
        if (flag === "--help" || flag === "-h") {
          return { command: "help" };
        }
        if (flag === "--no-load") {
          load = false;
          continue;
        }
        if (flag === "--plist-dir") {
          const res = readFlagValue(argv, i, flag);
          plistDir = res.value;
          i = res.nextIndex;
          continue;
        }
        throw new CliUsageError(`不明なオプションです: ${token}`);
      }

      return {
        command: "launchd-uninstall",
        load,
        ...(plistDir !== undefined ? { plistDir } : {}),
      };
    }

    if (subcommand === "status") {
      let plistDir: string | undefined;

      for (let i = 2; i < argv.length; i += 1) {
        const token = argv[i] ?? "";
        const flag = flagNameOf(token);
        if (flag === "--help" || flag === "-h") {
          return { command: "help" };
        }
        if (flag === "--plist-dir") {
          const res = readFlagValue(argv, i, flag);
          plistDir = res.value;
          i = res.nextIndex;
          continue;
        }
        throw new CliUsageError(`不明なオプションです: ${token}`);
      }

      return {
        command: "launchd-status",
        ...(plistDir !== undefined ? { plistDir } : {}),
      };
    }

    throw new CliUsageError(`不明な launchd サブコマンドです: ${subcommand}`);
  }

  throw new CliUsageError(`不明なコマンドです: ${first}`);
}

export async function startPlayhostServe(
  options?: StartPlayhostServeOptions,
): Promise<ServeHandle> {
  const baseStdout =
    options?.stdout ?? ((line: string) => process.stdout.write(`${line}\n`));
  const logFile = options?.logFile;
  if (logFile) {
    // Validate and create log file path before binding server or watcher.
    appendTextFile(logFile, "");
  }
  const stdout = logFile
    ? (line: string) => {
        appendTextFile(logFile, `${line}\n`);
        baseStdout(line);
      }
    : baseStdout;
  const hostname = options?.host ?? DEFAULT_HOST;
  const port = options?.port ?? DEFAULT_PORT;

  const dataDir = resolveDataDir(
    options?.dataDir !== undefined
      ? { overrideDir: options.dataDir }
      : undefined,
  );
  const dropFolder =
    options?.dropFolder !== undefined
      ? validateDropFolder(options.dropFolder, dataDir)
      : (await readHostSettings({ dataDir })).dropFolder;

  const accessService = await createAccessService({ dataDir });
  const libraryService = await createLibraryService({ dataDir });
  const watcher = await startDropFolderWatcher({ dropFolder, libraryService });
  let server: ReturnType<typeof startHostServer> | undefined;
  let discoveryInfo: ReturnType<
    ReturnType<typeof createDiscoveryService>["getDiscoveryInfo"]
  >;
  let pin: string;

  try {
    const savesService = createSavesService({
      dataDir,
      isKnownGame: (id) => libraryService.getGame(id) !== undefined,
    });
    const gamePatchStore = createGamePatchStore({
      dataDir,
      isKnownGame: (id) => libraryService.getGame(id) !== undefined,
    });
    const deliveryService = createDeliveryService({
      libraryService,
      compatBundlePath: options?.compatBundlePath,
      webDistDir: options?.webDistDir,
      embeddedAssets: options?.embeddedAssets,
      gamePatchStore,
    });

    let boundPort = port;
    const discoveryService = createDiscoveryService({
      getPort: () => boundPort,
    });
    const app = createHostApp({
      accessService,
      libraryService,
      deliveryService,
      discoveryService,
      gamePatchStore,
      savesService,
    });

    server = startHostServer({
      hostname,
      port,
      fetch: (req, env) => app.fetch(req, env),
    });
    boundPort = server.port;

    discoveryInfo = discoveryService.getDiscoveryInfo();
    pin = accessService.getPin();
    const loopbackUrl = `http://127.0.0.1:${server.port}/`;

    stdout(`ホストを起動しました: ${loopbackUrl}`);
    stdout(`Bonjour URL: ${discoveryInfo.bonjourUrl}`);
    for (const ipUrl of discoveryInfo.ipUrls) {
      stdout(`補助 URL (IP): ${ipUrl}`);
    }
    stdout(`PIN: ${pin}`);
    stdout(`データディレクトリ: ${dataDir}`);
    stdout(`ゲーム置き場: ${dropFolder}`);
  } catch (error) {
    try {
      watcher.close();
    } finally {
      server?.stop();
    }
    throw error;
  }

  let closed = false;
  const close = (): void => {
    if (closed) {
      return;
    }
    closed = true;
    try {
      watcher.close();
    } finally {
      server?.stop();
    }
  };

  return {
    port: server.port,
    hostname: server.hostname,
    bonjourUrl: discoveryInfo.bonjourUrl,
    ipUrls: discoveryInfo.ipUrls,
    pin,
    dataDir,
    dropFolder,
    close,
  };
}

export async function runCli(
  argv: readonly string[],
  options?: RunCliOptions,
): Promise<number> {
  const stdout =
    options?.stdout ?? ((line: string) => process.stdout.write(`${line}\n`));
  const stderr =
    options?.stderr ?? ((line: string) => process.stderr.write(`${line}\n`));

  try {
    const parsed = parseCliArgs(argv);

    if (parsed.command === "help") {
      stdout(formatCliHelp());
      return 0;
    }

    if (parsed.command === "serve") {
      const handle = await startPlayhostServe({
        host: parsed.host,
        port: parsed.port,
        dataDir: parsed.dataDir,
        dropFolder: parsed.dropFolder,
        logFile: parsed.logFile,
        compatBundlePath: options?.compatBundlePath,
        webDistDir: options?.webDistDir,
        embeddedAssets: options?.embeddedAssets,
        stdout,
      });
      try {
        options?.onServeStarted?.(handle);
      } catch (error) {
        handle.close();
        throw error;
      }

      if (options?.registerSignalHandlers === false) {
        return 0;
      }

      await new Promise<void>((resolvePromise) => {
        const shutdown = (): void => {
          process.off("SIGINT", shutdown);
          process.off("SIGTERM", shutdown);
          handle.close();
          resolvePromise();
        };
        process.on("SIGINT", shutdown);
        process.on("SIGTERM", shutdown);
      });
      return 0;
    }

    const platform = options?.platform ?? process.platform;
    if (parsed.command === "autostart-install") {
      if (platform === "win32") {
        const result = await installWindowsTask({
          host: parsed.host,
          port: parsed.port,
          dataDir: parsed.dataDir,
          dropFolder: parsed.dropFolder,
          binaryPath: parsed.binaryPath,
          xmlDir: parsed.xmlDir,
          hidden: parsed.hidden,
          load: parsed.load,
          platform,
        });
        stdout(`タスクスケジューラに登録しました: ${result.taskName}`);
        stdout(`XML: ${result.xmlPath}`);
        stdout(`実行ファイル: ${result.binaryPath}`);
        stdout(`ログファイル: ${result.logFilePath}`);
        stdout(
          `登録状態: ${result.registered ? "registered" : "not registered"}`,
        );
        return 0;
      }
      if (platform === "darwin") {
        const result = await installLaunchAgent({
          host: parsed.host,
          port: parsed.port,
          dataDir: parsed.dataDir,
          dropFolder: parsed.dropFolder,
          binaryPath: parsed.binaryPath,
          plistDir: parsed.plistDir,
          load: parsed.load,
          platform,
        });
        stdout(`launchd に登録しました: ${result.plistPath}`);
        stdout(`実行ファイル: ${result.binaryPath}`);
        stdout(`読み込み状態: ${result.loaded ? "loaded" : "not loaded"}`);
        return 0;
      }
      throw new Error(
        `autostart is supported on Windows and macOS only (current: ${platform})`,
      );
    }

    if (parsed.command === "autostart-uninstall") {
      if (platform === "win32") {
        const result = uninstallWindowsTask({
          xmlDir: parsed.xmlDir,
          dataDir: parsed.dataDir,
          load: parsed.load,
          platform,
        });
        stdout(
          result.removed
            ? `タスクスケジューラの設定を削除しました: ${result.xmlPath}`
            : `タスクスケジューラの設定は見つかりませんでした: ${result.xmlPath}`,
        );
        stdout(
          `解除状態: ${result.unregistered ? "unregistered" : "not unregistered"}`,
        );
        return 0;
      }
      if (platform === "darwin") {
        const result = uninstallLaunchAgent({
          plistDir: parsed.plistDir,
          load: parsed.load,
          platform,
        });
        stdout(
          result.removed
            ? `launchd の設定を削除しました: ${result.plistPath}`
            : `launchd の設定は見つかりませんでした: ${result.plistPath}`,
        );
        stdout(`解除状態: ${result.unloaded ? "unloaded" : "not unloaded"}`);
        return 0;
      }
      throw new Error(
        `autostart is supported on Windows and macOS only (current: ${platform})`,
      );
    }

    if (parsed.command === "autostart-status") {
      if (platform === "win32") {
        const status = getWindowsTaskStatus({
          xmlDir: parsed.xmlDir,
          dataDir: parsed.dataDir,
          platform,
        });
        stdout(`タスク名: ${status.taskName}`);
        stdout(`XML: ${status.xmlPath}`);
        stdout(
          `設定ファイル: ${status.installed ? "installed" : "not installed"}`,
        );
        stdout(
          `登録状態: ${status.registered ? "registered" : "not registered"}`,
        );
        return 0;
      }
      if (platform === "darwin") {
        const status = getLaunchAgentStatus({
          plistDir: parsed.plistDir,
          platform,
        });
        stdout(`ラベル: ${status.label}`);
        stdout(`plist: ${status.plistPath}`);
        stdout(`登録状態: ${status.installed ? "installed" : "not installed"}`);
        stdout(`読み込み状態: ${status.loaded ? "loaded" : "not loaded"}`);
        return 0;
      }
      throw new Error(
        `autostart is supported on Windows and macOS only (current: ${platform})`,
      );
    }

    if (parsed.command === "task-install") {
      const result = await installWindowsTask({
        host: parsed.host,
        port: parsed.port,
        dataDir: parsed.dataDir,
        dropFolder: parsed.dropFolder,
        binaryPath: parsed.binaryPath,
        xmlDir: parsed.xmlDir,
        hidden: parsed.hidden,
        load: parsed.load,
      });
      stdout(`タスクスケジューラに登録しました: ${result.taskName}`);
      stdout(`XML: ${result.xmlPath}`);
      stdout(`実行ファイル: ${result.binaryPath}`);
      stdout(`ログファイル: ${result.logFilePath}`);
      stdout(
        `登録状態: ${result.registered ? "registered" : "not registered"}`,
      );
      return 0;
    }

    if (parsed.command === "task-uninstall") {
      const result = uninstallWindowsTask({
        xmlDir: parsed.xmlDir,
        dataDir: parsed.dataDir,
        load: parsed.load,
      });
      stdout(
        result.removed
          ? `タスクスケジューラの設定を削除しました: ${result.xmlPath}`
          : `タスクスケジューラの設定は見つかりませんでした: ${result.xmlPath}`,
      );
      stdout(
        `解除状態: ${result.unregistered ? "unregistered" : "not unregistered"}`,
      );
      return 0;
    }

    if (parsed.command === "task-status") {
      const status = getWindowsTaskStatus({
        xmlDir: parsed.xmlDir,
        dataDir: parsed.dataDir,
      });
      stdout(`タスク名: ${status.taskName}`);
      stdout(`XML: ${status.xmlPath}`);
      stdout(
        `設定ファイル: ${status.installed ? "installed" : "not installed"}`,
      );
      stdout(
        `登録状態: ${status.registered ? "registered" : "not registered"}`,
      );
      return 0;
    }

    if (parsed.command === "launchd-install") {
      const result = await installLaunchAgent({
        host: parsed.host,
        port: parsed.port,
        dataDir: parsed.dataDir,
        dropFolder: parsed.dropFolder,
        binaryPath: parsed.binaryPath,
        plistDir: parsed.plistDir,
        load: parsed.load,
      });
      stdout(`launchd に登録しました: ${result.plistPath}`);
      stdout(`実行ファイル: ${result.binaryPath}`);
      stdout(`読み込み状態: ${result.loaded ? "loaded" : "not loaded"}`);
      return 0;
    }

    if (parsed.command === "launchd-uninstall") {
      const result = uninstallLaunchAgent({
        plistDir: parsed.plistDir,
        load: parsed.load,
      });
      stdout(
        result.removed
          ? `launchd の設定を削除しました: ${result.plistPath}`
          : `launchd の設定は見つかりませんでした: ${result.plistPath}`,
      );
      stdout(`解除状態: ${result.unloaded ? "unloaded" : "not unloaded"}`);
      return 0;
    }

    const status = getLaunchAgentStatus({
      plistDir: parsed.plistDir,
    });
    stdout(`ラベル: ${status.label}`);
    stdout(`plist: ${status.plistPath}`);
    stdout(`登録状態: ${status.installed ? "installed" : "not installed"}`);
    stdout(`読み込み状態: ${status.loaded ? "loaded" : "not loaded"}`);
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr(message);
    if (error instanceof CliUsageError) {
      stderr("");
      stderr(formatCliHelp());
    }
    return 1;
  }
}
