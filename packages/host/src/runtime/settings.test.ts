import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { resolveDataDir } from "./data-dir";
import {
  DropFolderOverlapError,
  readHostSettings,
  writeHostSettings,
} from "./settings";

const tempDirs: string[] = [];

function makeTempRoot(): { root: string; dataDir: string; gamesDir: string } {
  const root = mkdtempSync(join(tmpdir(), "playhost-settings-test-"));
  tempDirs.push(root);
  const dataDir = resolveDataDir({ overrideDir: join(root, "data") });
  const gamesDir = join(root, "games");
  return { root, dataDir, gamesDir };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("host settings storage (R0010-3)", () => {
  test("returns defaultDropFolder when settings.json does not exist", async () => {
    const { dataDir, gamesDir } = makeTempRoot();
    const settings = await readHostSettings({
      dataDir,
      defaultDropFolder: gamesDir,
    });
    expect(settings).toEqual({ dropFolder: resolve(gamesDir) });
  });

  test("persists and reloads valid sibling dropFolder (including shared prefix)", async () => {
    const { root, dataDir } = makeTempRoot();
    const siblingDropFolder = join(root, "data-games");

    await writeHostSettings({
      dataDir,
      settings: { dropFolder: siblingDropFolder },
    });

    const loaded = await readHostSettings({
      dataDir,
      defaultDropFolder: join(root, "fallback"),
    });
    expect(loaded).toEqual({ dropFolder: resolve(siblingDropFolder) });
  });

  test("rejects dropFolder overlapping dataDir without writing settings.json", async () => {
    const { root, dataDir } = makeTempRoot();
    const settingsFile = join(dataDir, "settings.json");

    // Equal to dataDir
    await expect(
      writeHostSettings({
        dataDir,
        settings: { dropFolder: dataDir },
      }),
    ).rejects.toThrow(DropFolderOverlapError);
    expect(existsSync(settingsFile)).toBe(false);

    // Inside dataDir (child)
    await expect(
      writeHostSettings({
        dataDir,
        settings: { dropFolder: join(dataDir, "games") },
      }),
    ).rejects.toThrow(DropFolderOverlapError);
    expect(existsSync(settingsFile)).toBe(false);

    // Parent / ancestor of dataDir
    await expect(
      writeHostSettings({
        dataDir,
        settings: { dropFolder: root },
      }),
    ).rejects.toThrow(DropFolderOverlapError);
    expect(existsSync(settingsFile)).toBe(false);
  });

  test("does not overwrite previously saved valid settings when rejecting an overlapping dropFolder", async () => {
    const { dataDir, gamesDir } = makeTempRoot();
    await writeHostSettings({
      dataDir,
      settings: { dropFolder: gamesDir },
    });

    await expect(
      writeHostSettings({
        dataDir,
        settings: { dropFolder: join(dataDir, "nested") },
      }),
    ).rejects.toThrow(DropFolderOverlapError);

    const loaded = await readHostSettings({
      dataDir,
      defaultDropFolder: "/unused",
    });
    expect(loaded).toEqual({ dropFolder: resolve(gamesDir) });
  });

  test("rejects '..games' child, symlink-to-dataDir, empty dataDir, and overlapping settings on disk", async () => {
    const { root, dataDir } = makeTempRoot();
    mkdirSync(dataDir, { recursive: true });
    const symlinkToData = join(root, "alias-to-data");
    symlinkSync(dataDir, symlinkToData);

    await expect(
      writeHostSettings({
        dataDir,
        settings: { dropFolder: join(dataDir, "..games") },
      }),
    ).rejects.toThrow(DropFolderOverlapError);

    await expect(
      writeHostSettings({
        dataDir,
        settings: { dropFolder: symlinkToData },
      }),
    ).rejects.toThrow(DropFolderOverlapError);

    await expect(
      writeHostSettings({
        dataDir: "   ",
        settings: { dropFolder: join(root, "games") },
      }),
    ).rejects.toThrow();

    writeFileSync(
      join(dataDir, "settings.json"),
      JSON.stringify({ dropFolder: join(dataDir, "inside") }),
      "utf8",
    );
    await expect(readHostSettings({ dataDir })).rejects.toThrow(
      DropFolderOverlapError,
    );
  });
});
