import { join, resolve } from "node:path";
import {
  access,
  delivery,
  discovery,
  http,
  library,
  runtime,
  saves,
} from "../packages/host/src";

const repoRoot = resolve(import.meta.dir, "..");
const testGamePath =
  process.env.PLAYHOST_TEST_GAME_DIR ??
  join(repoRoot, "fixtures", "mv-test-game");
const compatBundlePath = join(
  repoRoot,
  "packages",
  "compat",
  "dist",
  "compat.iife.js",
);
const webDistDir = join(repoRoot, "packages", "web", "dist");

const dataDir = runtime.resolveDataDir();
const accessService = await access.createAccessService({ dataDir });
const libraryService = await library.createLibraryService({ dataDir });
const registered =
  process.env.PLAYHOST_SKIP_INITIAL_REGISTER === "1"
    ? undefined
    : await libraryService.registerByPath(testGamePath);
await libraryService.reconcileMissingGames();

const savesService = saves.createSavesService({
  dataDir,
  isKnownGame: (id) => libraryService.getGame(id) !== undefined,
});
const gamePatchStore = delivery.createGamePatchStore({
  dataDir,
  isKnownGame: (id) => libraryService.getGame(id) !== undefined,
});
const deliveryService = delivery.createDeliveryService({
  libraryService,
  compatBundlePath,
  webDistDir,
  gamePatchStore,
});
let boundPort = 0;
const envBonjourHost = process.env.PLAYHOST_TEST_BONJOUR_HOST?.trim();
const envLanIps = process.env.PLAYHOST_TEST_LAN_IPS?.split(",")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const discoveryService = discovery.createDiscoveryService({
  getPort: () => boundPort,
  ...(envBonjourHost ? { getLocalHostName: () => envBonjourHost } : {}),
  ...(envLanIps !== undefined ? { getLanIpv4Addresses: () => envLanIps } : {}),
});
const app = http.createHostApp({
  accessService,
  libraryService,
  deliveryService,
  discoveryService,
  gamePatchStore,
  savesService,
});

const server = runtime.startHostServer({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (req, env) => app.fetch(req, env),
});
boundPort = server.port;

const pin = await accessService.getPin();
process.stdout.write(
  `${JSON.stringify({
    url: `http://127.0.0.1:${server.port}`,
    port: server.port,
    gameId: registered?.id ?? "",
    pin,
    dataDir,
  })}\n`,
);

const shutdown = (): void => {
  server.stop();
  process.exit(0);
};

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
