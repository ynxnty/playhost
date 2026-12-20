import type { CompatRuntimeConfig } from "@playhost/contract";
import { applyMvStoragePatch } from "./mv";
import { applyMzStoragePatch } from "./mz";

export function applyStoragePatch(config: CompatRuntimeConfig): void {
  if (config.engine === "mv") {
    applyMvStoragePatch(config);
    return;
  }
  applyMzStoragePatch(config);
}
