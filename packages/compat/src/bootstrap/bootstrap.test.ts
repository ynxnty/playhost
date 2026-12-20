import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  PLAYHOST_COMPAT_APPLIED_KEY,
  PLAYHOST_GLOBAL_KEY,
} from "@playhost/contract";
import { bootstrapCompat, COMPAT_PATCH_ORDER } from "./index";

describe("bootstrapCompat (R0015-1, R0015-2, R0015-3)", () => {
  test("applies nwjs -> storage -> overlay in fixed order for MV and MZ", () => {
    const mvGlobal: Record<string, unknown> = {};
    const mvState = bootstrapCompat(
      { gameId: "game-mv", engine: "mv" },
      mvGlobal,
    );
    expect(mvState).toEqual({
      gameId: "game-mv",
      engine: "mv",
      order: ["nwjs", "storage", "overlay"],
    });
    expect(mvGlobal[PLAYHOST_COMPAT_APPLIED_KEY]).toEqual(mvState);

    const mzGlobal: Record<string, unknown> = {};
    const mzState = bootstrapCompat(
      { gameId: "game-mz", engine: "mz" },
      mzGlobal,
    );
    expect(mzState).toEqual({
      gameId: "game-mz",
      engine: "mz",
      order: [...COMPAT_PATCH_ORDER],
    });
  });

  test("is idempotent for repeated invocations with the same config", () => {
    const target: Record<string, unknown> = {};
    const first = bootstrapCompat({ gameId: "g1", engine: "mv" }, target);
    const second = bootstrapCompat({ gameId: "g1", engine: "mv" }, target);
    expect(second).toBe(first);
  });

  test("rejects missing or invalid engine without attempting detection", () => {
    const target: Record<string, unknown> = {};
    expect(() =>
      bootstrapCompat({ gameId: "g1", engine: "vxace" as "mv" }, target),
    ).toThrow();
  });

  test("built IIFE bundle auto-bootstraps from __PLAYHOST__ global", () => {
    const bundlePath = resolve(
      import.meta.dir,
      "..",
      "..",
      "dist",
      "compat.iife.js",
    );
    const code = readFileSync(bundlePath, "utf8");
    const sandbox = globalThis as unknown as Record<string, unknown>;
    const prevConfig = sandbox[PLAYHOST_GLOBAL_KEY];
    const prevApplied = sandbox[PLAYHOST_COMPAT_APPLIED_KEY];

    try {
      sandbox[PLAYHOST_GLOBAL_KEY] = { gameId: "iife-game", engine: "mv" };
      delete sandbox[PLAYHOST_COMPAT_APPLIED_KEY];
      new Function(code)();
      expect(sandbox[PLAYHOST_COMPAT_APPLIED_KEY]).toEqual({
        gameId: "iife-game",
        engine: "mv",
        order: ["nwjs", "storage", "overlay"],
      });
    } finally {
      if (prevConfig === undefined) {
        delete sandbox[PLAYHOST_GLOBAL_KEY];
      } else {
        sandbox[PLAYHOST_GLOBAL_KEY] = prevConfig;
      }
      if (prevApplied === undefined) {
        delete sandbox[PLAYHOST_COMPAT_APPLIED_KEY];
      } else {
        sandbox[PLAYHOST_COMPAT_APPLIED_KEY] = prevApplied;
      }
    }
  });
});
