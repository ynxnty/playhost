import type { CompatRuntimeConfig } from "@playhost/contract";
import { applyMvStoragePatch } from "./mv";
import { applyMzStoragePatch } from "./mz";

export function applyStoragePatch(
  config: CompatRuntimeConfig,
  targetGlobal: Record<string, unknown> = globalThis as unknown as Record<
    string,
    unknown
  >,
): void {
  if (config.engine === "mv") {
    applyMvStoragePatch(config, targetGlobal);
    return;
  }
  applyMzStoragePatch(config, targetGlobal);
}
