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
  getLaunchAgentStatus,
  installLaunchAgent,
  readHostSettings,
  resolveDataDir,
  startHostServer,
  uninstallLaunchAgent,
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
    "  playhost serve [--host <ホスト>] [--port <ポート>] [--data-dir <dir>] [--drop-folder <dir>]",
    "  playhost launchd install [--host <ホスト>] [--port <ポート>] [--data-dir <dir>] [--drop-folder <dir>] [--binary <path>] [--plist-dir <dir>] [--no-load]",
    "  playhost launchd uninstall [--plist-dir <dir>] [--no-load]",
    "  playhost launchd status [--plist-dir <dir>]",
    "  playhost help",
    "",
    "説明:",
    `  serve               ホストを起動し、ライブラリとゲームを LAN に配信します（既定: ${DEFAULT_HOST}:${DEFAULT_PORT}）`,
    "  launchd install     ログイン時に自動起動する LaunchAgent を登録します（macOS）",
    "  launchd uninstall   LaunchAgent の登録を解除して plist を削除します",
    "  launchd status      LaunchAgent の登録状態を表示します",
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
      throw new CliUsageError(`不明なオプションです: ${token}`);
    }

    return {
      command: "serve",
      host,
      port,
      ...(dataDir !== undefined ? { dataDir } : {}),
      ...(dropFolder !== undefined ? { dropFolder } : {}),
    };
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
  const stdout =
    options?.stdout ?? ((line: string) => process.stdout.write(`${line}\n`));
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
