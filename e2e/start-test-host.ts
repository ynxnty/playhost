import { join, resolve } from "node:path";
import {
  access,
  delivery,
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

const dataDir = runtime.resolveDataDir();
const accessService = await access.createAccessService({ dataDir });
const libraryService = await library.createLibraryService({ dataDir });
const registered = await libraryService.registerByPath(testGamePath);
const savesService = saves.createSavesService({
  dataDir,
  isKnownGame: (id) => libraryService.getGame(id) !== undefined,
});
const deliveryService = delivery.createDeliveryService({
  libraryService,
  compatBundlePath,
});
const app = http.createHostApp({
  accessService,
  libraryService,
  deliveryService,
  savesService,
  registerRoutes: (hostApp) => {
    hostApp.get("/", (c) =>
      c.html(
        "<!doctype html><html lang='ja'><head><meta charset='utf-8'><title>PlayHost Library</title></head><body><main id='playhost-library-placeholder'>Library</main></body></html>",
      ),
    );
  },
});

const server = runtime.startHostServer({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (req, env) => app.fetch(req, env),
});

const pin = await accessService.getPin();
process.stdout.write(
  `${JSON.stringify({
    url: `http://127.0.0.1:${server.port}`,
    gameId: registered.id,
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
