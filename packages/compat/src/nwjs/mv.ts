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
 * Installs browser replacements for MV Node / NW.js globals (`process`, `nw`,
 * and `require` for `fs`, `path`, `os`, `nw.gui`). Reads under `/game/*` are
 * routed read-only to `/games/:gameId/*`; writes stay strictly in memory.
 */
export function applyMvNwjsPatch(
  config: CompatRuntimeConfig,
  targetGlobal: NwjsTargetGlobal = globalThis as unknown as NwjsTargetGlobal,
): void {
  const { sync: fsReplacement } = createVirtualFsBundle(config, targetGlobal);
  const processReplacement = createProcessStub();
  const nwReplacement = createNwStub(targetGlobal);
  const osReplacement = createOsStub();

  const modules: Record<string, unknown> = {
    fs: fsReplacement,
    path: posixPath,
    os: osReplacement,
    events: createEventsModule(),
    "nw.gui": nwReplacement,
  };

  targetGlobal.process = processReplacement;
  targetGlobal.nw = nwReplacement;
  targetGlobal.require = createVirtualRequire(modules);
}
