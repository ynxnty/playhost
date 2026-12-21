import type { CompatRuntimeConfig } from "@playhost/contract";
import { posixPath } from "./posix-path";
import {
  createBufferModule,
  createEventsModule,
  createNwStub,
  createOsStub,
  createProcessStub,
  createUrlModule,
  createUtilModule,
  createVirtualRequire,
  installCommonNodeGlobals,
} from "./stubs";
import { createVirtualFsBundle, type NwjsTargetGlobal } from "./vfs";

/**
 * Installs browser replacements for MZ Node / NW.js globals (`process`, `nw`
 * with `nw.process`, `global`, `Buffer`, `setImmediate`, and `require` for
 * `fs` with `.promises`, `fs/promises`, `path`, `os`, `events`, `process`,
 * `buffer`, `util`, `url`, `nw.gui`). Reads under `/game/*` are routed
 * read-only to `/games/:gameId/*`; writes stay strictly in memory.
 */
export function applyMzNwjsPatch(
  config: CompatRuntimeConfig,
  targetGlobal: NwjsTargetGlobal = globalThis as unknown as NwjsTargetGlobal,
): void {
  const { sync: fsReplacement, promises: fsPromisesReplacement } =
    createVirtualFsBundle(config, targetGlobal);
  const fsWithPromises = Object.assign({}, fsReplacement, {
    promises: fsPromisesReplacement,
  });
  const processReplacement = createProcessStub();
  const nwReplacement = createNwStub(targetGlobal, processReplacement);
  const osReplacement = createOsStub();

  const modules: Record<string, unknown> = {
    fs: fsWithPromises,
    "fs/promises": fsPromisesReplacement,
    path: posixPath,
    os: osReplacement,
    events: createEventsModule(),
    process: processReplacement,
    buffer: createBufferModule(),
    util: createUtilModule(),
    url: createUrlModule(),
    "nw.gui": nwReplacement,
  };
  const virtualRequire = createVirtualRequire(modules);
  processReplacement.mainModule.require = virtualRequire;
  nwReplacement.require = virtualRequire;

  targetGlobal.process = processReplacement;
  targetGlobal.nw = nwReplacement;
  targetGlobal.require = virtualRequire;
  installCommonNodeGlobals(targetGlobal);
}
