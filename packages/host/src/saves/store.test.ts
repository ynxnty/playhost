import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createSavesService,
  InvalidSaveSlotError,
  SaveGameNotFoundError,
} from "./index";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "playhost-saves-test-")));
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

describe("saves/store (R0003-2, R0003-3, R0003-4, R0008-1)", () => {
  test("saves, loads, and lists slots isolated by game ID", async () => {
    const dataDir = makeTempDir();
    const known = new Set(["game_alpha_01", "game_bravo_02"]);
    const saves = createSavesService({
      dataDir,
      isKnownGame: (id) => known.has(id),
    });

    expect(saves.listSlots("game_alpha_01")).toEqual([]);
    expect(await saves.loadSlot("game_alpha_01", "file1")).toBeNull();

    const written = await saves.saveSlot(
      "game_alpha_01",
      "file1",
      '{"gold":777}',
    );
    await saves.saveSlot("game_alpha_01", "global", "[null,{}]");
    await saves.saveSlot("game_bravo_02", "file1", '{"gold":9}');

    expect(written.slot).toBe("file1");
    expect(Number.isNaN(Date.parse(written.updatedAt))).toBe(false);
    expect(saves.listSlots("game_alpha_01")).toEqual(["file1", "global"]);
    expect(saves.listSlots("game_bravo_02")).toEqual(["file1"]);

    const loadedA = await saves.loadSlot("game_alpha_01", "file1");
    const loadedB = await saves.loadSlot("game_bravo_02", "file1");
    expect(loadedA?.data).toBe('{"gold":777}');
    expect(loadedB?.data).toBe('{"gold":9}');
  });

  test("rejects unknown game IDs and invalid or traversal slot names", async () => {
    const dataDir = makeTempDir();
    const saves = createSavesService({
      dataDir,
      isKnownGame: (id) => id === "game_alpha_01",
    });

    expect(() => saves.listSlots("unknown_game_01")).toThrow(
      SaveGameNotFoundError,
    );
    await expect(saves.loadSlot("unknown_game_01", "file1")).rejects.toThrow(
      SaveGameNotFoundError,
    );
    await expect(
      saves.saveSlot("unknown_game_01", "file1", "{}"),
    ).rejects.toThrow(SaveGameNotFoundError);

    for (const badSlot of ["", "../secret", "a/b", ".hidden", "slot.sav"]) {
      await expect(saves.loadSlot("game_alpha_01", badSlot)).rejects.toThrow(
        InvalidSaveSlotError,
      );
      await expect(
        saves.saveSlot("game_alpha_01", badSlot, "{}"),
      ).rejects.toThrow(InvalidSaveSlotError);
    }
  });

  test("allows concurrent overwrites with last-writer-wins and exposes no delete method", async () => {
    const dataDir = makeTempDir();
    const saves = createSavesService({
      dataDir,
      isKnownGame: (id) => id === "game_alpha_01",
    });

    await Promise.all([
      saves.saveSlot("game_alpha_01", "file1", '{"v":1}'),
      saves.saveSlot("game_alpha_01", "file1", '{"v":2}'),
    ]);
    await saves.saveSlot("game_alpha_01", "file1", '{"v":3}');

    expect((await saves.loadSlot("game_alpha_01", "file1"))?.data).toBe(
      '{"v":3}',
    );

    const methodNames = Object.keys(saves);
    expect(methodNames.sort()).toEqual(["listSlots", "loadSlot", "saveSlot"]);
  });
});
