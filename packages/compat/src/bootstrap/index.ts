import type { CompatRuntimeConfig, GameEngine } from "@playhost/contract";
import {
  PLAYHOST_COMPAT_APPLIED_KEY,
  PLAYHOST_GLOBAL_KEY,
} from "@playhost/contract/compat-keys";
import { applyNwjsPatch } from "../nwjs";
import { applyOverlayPatch } from "../overlay";
import { applyStoragePatch } from "../storage";

export const COMPAT_PATCH_ORDER = ["nwjs", "storage", "overlay"] as const;

export interface CompatAppliedState {
  gameId: string;
  engine: GameEngine;
  order: readonly (typeof COMPAT_PATCH_ORDER)[number][];
}

type TargetGlobal = Record<string, unknown>;

function isValidRuntimeConfig(value: unknown): value is CompatRuntimeConfig {
  if (!value || typeof value !== "object") {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.gameId === "string" &&
    candidate.gameId.length > 0 &&
    (candidate.engine === "mv" || candidate.engine === "mz")
  );
}

/**
 * Applies all Common Patch concern modules in fixed order using the engine
 * determined by the host. Never detects the engine itself (R0015-2).
 */
export function bootstrapCompat(
  config: CompatRuntimeConfig,
  targetGlobal: TargetGlobal = globalThis as unknown as TargetGlobal,
): CompatAppliedState {
  if (!isValidRuntimeConfig(config)) {
    throw new Error("Invalid compat runtime config received from host");
  }

  const existing = targetGlobal[PLAYHOST_COMPAT_APPLIED_KEY] as
    | CompatAppliedState
    | undefined;
  if (
    existing &&
    existing.gameId === config.gameId &&
    existing.engine === config.engine
  ) {
    return existing;
  }

  // R0015-1: Only bootstrap/ coordinates concern modules.
  applyNwjsPatch(config, targetGlobal);
  applyStoragePatch(config, targetGlobal);
  applyOverlayPatch(config, targetGlobal);

  const applied: CompatAppliedState = {
    gameId: config.gameId,
    engine: config.engine,
    order: [...COMPAT_PATCH_ORDER],
  };
  targetGlobal[PLAYHOST_COMPAT_APPLIED_KEY] = applied;
  return applied;
}

const currentGlobal = globalThis as unknown as TargetGlobal;
if (PLAYHOST_GLOBAL_KEY in currentGlobal) {
  bootstrapCompat(
    currentGlobal[PLAYHOST_GLOBAL_KEY] as CompatRuntimeConfig,
    currentGlobal,
  );
}
