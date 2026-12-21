import type { CompatRuntimeConfig } from "@playhost/contract";
import { posixPath } from "./posix-path";
import {
  createEventsModule,
  createNwStub,
  createOsStub,
  createProcessStub,
  createVirtualRequire,
} from "./stubs";
import { createVirtualFsBundle, type NwjsTargetGlobal } from "./vfs";

/**
 * Installs browser replacements for MZ Node / NW.js globals (`process`, `nw`
 * with `nw.process`, and `require` for `fs` with `.promises`, `fs/promises`,
 * `path`, `os`, `nw.gui`). Reads under `/game/*` are routed read-only to
 * `/games/:gameId/*`; writes stay strictly in memory.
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
    "nw.gui": nwReplacement,
  };

  targetGlobal.process = processReplacement;
  targetGlobal.nw = nwReplacement;
  targetGlobal.require = createVirtualRequire(modules);
}
