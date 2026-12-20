import type { CompatRuntimeConfig } from "@playhost/contract";
import { applyMvNwjsPatch } from "./mv";
import { applyMzNwjsPatch } from "./mz";
import type { NwjsTargetGlobal } from "./vfs";

export function applyNwjsPatch(
  config: CompatRuntimeConfig,
  targetGlobal: NwjsTargetGlobal = globalThis as unknown as NwjsTargetGlobal,
): void {
  if (config.engine === "mv") {
    applyMvNwjsPatch(config, targetGlobal);
    return;
  }
  applyMzNwjsPatch(config, targetGlobal);
}
