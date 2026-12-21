import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  expandHomePath,
  isOverlappingPath,
  PLAYHOST_DATA_DIR_ENV,
  resolveDataDir,
  resolveDefaultDropFolder,
  resolveGamePatchDir,
  resolveGameSavesDir,
  resolveLibraryFilePath,
  WINDOWS_LOCAL_APPDATA_ENV,
} from "./data-dir";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "playhost-datadir-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("resolveDataDir", () => {
  test("returns resolved overrideDir when explicitly provided", () => {
    const dir = makeTempDir();
    const relativeTarget = join(dir, "nested", "..", "data");
    expect(resolveDataDir({ overrideDir: relativeTarget })).toBe(
      resolve(join(dir, "data")),
    );
  });

  test("returns resolved env override when PLAYHOST_DATA_DIR is set", () => {
    const dir = makeTempDir();
    const envDir = join(dir, "env-data");
    expect(
      resolveDataDir({
        env: { [PLAYHOST_DATA_DIR_ENV]: envDir },
      }),
    ).toBe(resolve(envDir));
  });

  test("prefers explicit overrideDir over env variable", () => {
    const dir = makeTempDir();
    const explicit = join(dir, "explicit");
    const fromEnv = join(dir, "from-env");
    expect(
      resolveDataDir({
        overrideDir: explicit,
        env: { [PLAYHOST_DATA_DIR_ENV]: fromEnv },
      }),
    ).toBe(resolve(explicit));
  });

  test("resolveDefaultDropFolder resolves Games/RPGMaker under provided home", () => {
    expect(resolveDefaultDropFolder("/Users/tester")).toBe(
      join("/Users/tester", "Games", "RPGMaker"),
    );
  });

  test("expandHomePath expands ~ and ~/ against the provided home directory", () => {
    expect(expandHomePath("~", "/Users/tester")).toBe("/Users/tester");
    expect(expandHomePath("~/Games/RPGMaker", "/Users/tester")).toBe(
      join("/Users/tester", "Games", "RPGMaker"),
    );
    expect(expandHomePath("/abs/path", "/Users/tester")).toBe("/abs/path");
  });

  test("throws when PLAYHOST_DATA_DIR or overrideDir is empty or whitespace", () => {
    expect(() => resolveDataDir({ overrideDir: "   " })).toThrow();
    expect(() =>
      resolveDataDir({ env: { [PLAYHOST_DATA_DIR_ENV]: "" } }),
    ).toThrow();
  });

  test("resolves Windows local app data env and default fallback when platform is win32", () => {
    const appDataSeg = ["App", "Data"].join("");
    const appDirName = ["Play", "Host"].join("");
    const localBase = `C:\\Users\\Alice\\${appDataSeg}\\Local`;
    const expected = `${localBase}\\${appDirName}`;

    expect(
      resolveDataDir({
        platform: "win32",
        env: { [WINDOWS_LOCAL_APPDATA_ENV]: localBase },
        homeDir: "C:\\Users\\Alice",
      }),
    ).toBe(expected);

    expect(
      resolveDataDir({
        platform: "win32",
        env: {},
        homeDir: "C:\\Users\\Alice",
      }),
    ).toBe(expected);

    // Explicit PLAYHOST_DATA_DIR overrides the Windows env var too.
    const dir = makeTempDir();
    expect(
      resolveDataDir({
        platform: "win32",
        env: {
          [PLAYHOST_DATA_DIR_ENV]: dir,
          [WINDOWS_LOCAL_APPDATA_ENV]: localBase,
        },
      }),
    ).toBe(resolve(dir));
  });
});

describe("isOverlappingPath", () => {
  test("detects identical, nested child, parent, and trailing slash overlaps", () => {
    const base = makeTempDir();
    const data = join(base, "data");
    const child = join(data, "games");
    const deepChild = join(data, "a", "b", "c");

    expect(isOverlappingPath(data, data)).toBe(true);
    expect(isOverlappingPath(data, `${data}/`)).toBe(true);
    expect(isOverlappingPath(data, child)).toBe(true);
    expect(isOverlappingPath(data, deepChild)).toBe(true);
    expect(isOverlappingPath(base, data)).toBe(true);
  });

  test("returns false for sibling paths sharing a string prefix", () => {
    const base = makeTempDir();
    const data = join(base, "data");
    const sibling = join(base, "data-games");

    expect(isOverlappingPath(data, sibling)).toBe(false);
    expect(isOverlappingPath(sibling, data)).toBe(false);
  });

  test("detects overlap across symlinks even when leaf directories do not exist yet", () => {
    const base = makeTempDir();
    const realDir = join(base, "real");
    const linkDir = join(base, "link");
    mkdirSync(realDir, { recursive: true });
    symlinkSync(realDir, linkDir);

    expect(
      isOverlappingPath(join(realDir, "state"), join(linkDir, "state", "sub")),
    ).toBe(true);
    expect(
      isOverlappingPath(join(realDir, "state"), join(linkDir, "games")),
    ).toBe(false);
  });

  test("detects child directory whose name starts with '..' and dangling symlinks", () => {
    const base = makeTempDir();
    const data = join(base, "data");
    const dotDotChild = join(data, "..games");
    expect(isOverlappingPath(data, dotDotChild)).toBe(true);

    const missingTarget = join(base, "uncreated-data");
    const danglingLink = join(base, "link-to-uncreated");
    symlinkSync(missingTarget, danglingLink);
    expect(isOverlappingPath(missingTarget, danglingLink)).toBe(true);
    expect(isOverlappingPath(missingTarget, join(danglingLink, "games"))).toBe(
      true,
    );
  });
});

describe("game-ID storage path resolvers (R0001-2, R0008-1)", () => {
  test("resolves library.json, saves/<gameId>, and patches/<gameId> strictly inside dataDir", () => {
    const dataDir = makeTempDir();
    const gameId = "AbCdEfGh_1234-5678";

    expect(resolveLibraryFilePath(dataDir)).toBe(
      join(resolve(dataDir), "library.json"),
    );
    expect(resolveGameSavesDir(gameId, dataDir)).toBe(
      join(resolve(dataDir), "saves", gameId),
    );
    expect(resolveGamePatchDir(gameId, dataDir)).toBe(
      join(resolve(dataDir), "patches", gameId),
    );
  });

  test("rejects folder paths, traversal sequences, and malformed game IDs", () => {
    const dataDir = makeTempDir();
    for (const invalidId of [
      "",
      "short",
      "../escape",
      "/Users/foo/game",
      "nested/game-id",
      "game id spaces",
    ]) {
      expect(() => resolveGameSavesDir(invalidId, dataDir)).toThrow();
      expect(() => resolveGamePatchDir(invalidId, dataDir)).toThrow();
    }
  });
});
