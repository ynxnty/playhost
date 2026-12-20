import type { CompatRuntimeConfig } from "@playhost/contract";
import { applyMvNwjsPatch } from "./mv";
import { applyMzNwjsPatch } from "./mz";

export function applyNwjsPatch(config: CompatRuntimeConfig): void {
  if (config.engine === "mv") {
    applyMvNwjsPatch(config);
    return;
  }
  applyMzNwjsPatch(config);
}
