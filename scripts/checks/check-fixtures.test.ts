import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateTestGameAssets } from "../generate-test-game-assets";
import { checkFixtures } from "./check-fixtures";

const tempDirs: string[] = [];

function createRepoFixture(): string {
  const root = mkdtempSync(join(tmpdir(), "playhost-fixtures-check-"));
  tempDirs.push(root);
  const gameDir = join(root, "fixtures", "mv-test-game");
  mkdirSync(gameDir, { recursive: true });
  writeFileSync(
    join(gameDir, "LICENSE.mv-corescript"),
    "MIT License\n",
    "utf8",
  );
  generateTestGameAssets(gameDir);
  return root;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("checkFixtures (R0009-3, R0009-4)", () => {
  test("passes for a clean repo with generated MV test game assets and MIT license", () => {
    const root = createRepoFixture();
    const result = checkFixtures({ rootDir: root });
    expect(result.errors).toEqual([]);
  });

  test("fails when rmmz_*.js is present anywhere including fixtures", () => {
    const root = createRepoFixture();
    writeFileSync(
      join(root, "fixtures", "mv-test-game", "rmmz_core.js"),
      "// forbidden",
      "utf8",
    );
    const result = checkFixtures({ rootDir: root });
    expect(result.errors.some((e) => e.includes("R0009-3"))).toBe(true);
    expect(result.errors.some((e) => e.includes("rmmz_core.js"))).toBe(true);
  });

  test("fails when RPG Maker game data exists outside fixtures/mv-test-game/", () => {
    const root = createRepoFixture();
    mkdirSync(join(root, "other", "data"), { recursive: true });
    writeFileSync(join(root, "other", "data", "System.json"), "{}", "utf8");
    writeFileSync(join(root, "other", "Title.rpgmvp"), "enc", "utf8");

    const result = checkFixtures({ rootDir: root });
    expect(result.errors.some((e) => e.includes("System.json"))).toBe(true);
    expect(result.errors.some((e) => e.includes("Title.rpgmvp"))).toBe(true);
  });

  test("fails when a generated test asset is altered or an extra media file is added", () => {
    const root = createRepoFixture();
    writeFileSync(
      join(root, "fixtures", "mv-test-game", "icon", "icon.png"),
      new Uint8Array([1, 2, 3]),
    );
    writeFileSync(
      join(root, "fixtures", "mv-test-game", "img", "titles1", "RtpLeak.png"),
      new Uint8Array([4, 5, 6]),
    );

    const result = checkFixtures({ rootDir: root });
    expect(
      result.errors.some(
        (e) => e.includes("R0009-4") && e.includes("icon/icon.png"),
      ),
    ).toBe(true);
    expect(
      result.errors.some(
        (e) => e.includes("R0009-4") && e.includes("RtpLeak.png"),
      ),
    ).toBe(true);
  });

  test("catches extra MV core scripts, font files, symlinks, and fixtures/dist", () => {
    const root = createRepoFixture();
    mkdirSync(join(root, "fixtures", "dist"), { recursive: true });
    writeFileSync(
      join(root, "fixtures", "dist", "rpg_objects.js"),
      "// stray",
      "utf8",
    );
    mkdirSync(join(root, "fixtures", "mv-test-game", "fonts"), {
      recursive: true,
    });
    writeFileSync(
      join(root, "fixtures", "mv-test-game", "fonts", "leak.ttf"),
      new Uint8Array([0, 1, 2]),
    );
    const { symlinkSync } = require("node:fs") as typeof import("node:fs");
    symlinkSync(
      "/nonexistent/rmmz_core.js",
      join(root, "fixtures", "mv-test-game", "rmmz_core.js"),
    );

    const result = checkFixtures({ rootDir: root });
    expect(result.errors.some((e) => e.includes("rpg_objects.js"))).toBe(true);
    expect(result.errors.some((e) => e.includes("leak.ttf"))).toBe(true);
    expect(result.errors.some((e) => e.includes("rmmz_core.js"))).toBe(true);
  });

  test("rejects patch.json files outside fixtures/ (R0006-2)", () => {
    const root = createRepoFixture();
    writeFileSync(join(root, "patch.json"), "{}", "utf8");
    writeFileSync(join(root, "game.patch.json"), "{}", "utf8");
    const result = checkFixtures({ rootDir: root });
    expect(result.errors.filter((e) => e.includes("R0006-2")).length).toBe(2);
  });
});
