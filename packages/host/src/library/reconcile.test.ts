import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  resolveDataDir,
  resolveGamePatchDir,
  resolveGameSavesDir,
} from "../runtime";
import { createLibraryService } from "./store";
import { startDropFolderWatcher } from "./watcher";

const tempDirs: string[] = [];

function makeTempDir(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `playhost-reconcile-${label}-`));
  tempDirs.push(dir);
  return realpathSync(dir);
}

function createSampleGame(
  root: string,
  engine: "mv" | "mz",
  title: string,
  versionId = 1,
): string {
  mkdirSync(join(root, "js"), { recursive: true });
  mkdirSync(join(root, "data"), { recursive: true });
  writeFileSync(join(root, "index.html"), "<html></html>", "utf8");
  writeFileSync(
    join(root, "js", engine === "mz" ? "rmmz_core.js" : "rpg_core.js"),
    "// core",
    "utf8",
  );
  writeFileSync(
    join(root, "data", "System.json"),
    JSON.stringify({
      gameTitle: title,
      versionId,
      hasEncryptedImages: false,
      hasEncryptedAudio: false,
    }),
    "utf8",
  );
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

describe("drop-folder scan, missing state, and fingerprint relink (R0004-4, R0008-3)", () => {
  test("auto-registers MV and MZ games in drop folder and ignores non-MV/MZ folders", async () => {
    const dataDir = resolveDataDir({ overrideDir: makeTempDir("data") });
    const dropFolder = makeTempDir("drop");

    createSampleGame(join(dropFolder, "mv-game"), "mv", "Auto MV");
    createSampleGame(join(dropFolder, "mz-game"), "mz", "Auto MZ");
    mkdirSync(join(dropFolder, "notes"), { recursive: true });
    writeFileSync(join(dropFolder, "notes", "readme.txt"), "hi", "utf8");

    const service = await createLibraryService({ dataDir });
    const result = await service.scanDropFolder(dropFolder);

    expect(result.registeredIds.length).toBe(2);
    expect(result.pendingCandidates).toEqual([]);
    expect(
      service
        .listGames()
        .map((g) => g.title)
        .sort(),
    ).toEqual(["Auto MV", "Auto MZ"]);
  });

  test("marks deleted game as missing without deleting registration, save data, or game patches (R0004-4)", async () => {
    const dataDir = resolveDataDir({ overrideDir: makeTempDir("data") });
    const dropFolder = makeTempDir("drop");
    const gameDir = createSampleGame(join(dropFolder, "my-game"), "mv", "Keep");

    const service = await createLibraryService({ dataDir });
    const game = await service.registerByPath(gameDir);

    const savesDir = resolveGameSavesDir(game.id, dataDir);
    const patchDir = resolveGamePatchDir(game.id, dataDir);
    mkdirSync(savesDir, { recursive: true });
    mkdirSync(patchDir, { recursive: true });
    const saveFile = join(savesDir, "file1.rmmzsave");
    const patchFile = join(patchDir, "patch.json");
    writeFileSync(saveFile, "save-bytes", "utf8");
    writeFileSync(patchFile, '{"ops":[]}', "utf8");

    // Delete the game folder completely.
    rmSync(gameDir, { recursive: true, force: true });

    const scanResult = await service.scanDropFolder(dropFolder);
    expect(scanResult.markedMissingIds).toEqual([game.id]);

    const reloaded = await createLibraryService({ dataDir });
    expect(reloaded.getGame(game.id)?.status).toBe("missing");
    expect(existsSync(saveFile)).toBe(true);
    expect(readFileSync(saveFile, "utf8")).toBe("save-bytes");
    expect(existsSync(patchFile)).toBe(true);
    expect(readFileSync(patchFile, "utf8")).toBe('{"ops":[]}');
  });

  test("auto-relinks when a single missing game matches fingerprint, preserving game ID and saves (R0008-3)", async () => {
    const dataDir = resolveDataDir({ overrideDir: makeTempDir("data") });
    const dropFolder = makeTempDir("drop");
    const oldDir = createSampleGame(join(dropFolder, "old-name"), "mz", "Move");

    const service = await createLibraryService({ dataDir });
    const game = await service.registerByPath(oldDir);

    const savesDir = resolveGameSavesDir(game.id, dataDir);
    mkdirSync(savesDir, { recursive: true });
    const saveFile = join(savesDir, "slot1.save");
    writeFileSync(saveFile, "progress-1", "utf8");

    const newDir = join(dropFolder, "renamed-folder");
    renameSync(oldDir, newDir);

    const result = await service.scanDropFolder(dropFolder);
    expect(result.autoRelinkedIds).toEqual([game.id]);
    expect(result.registeredIds).toEqual([]);
    expect(result.pendingCandidates).toEqual([]);

    const updated = service.getGame(game.id);
    expect(updated?.status).toBe("available");
    expect(updated?.folderPath).toBe(newDir);
    expect(readFileSync(saveFile, "utf8")).toBe("progress-1");
  });

  test("does NOT auto-relink when multiple missing games share the same fingerprint (R0008-3)", async () => {
    const dataDir = resolveDataDir({ overrideDir: makeTempDir("data") });
    const dropFolder = makeTempDir("drop");
    const copyA = createSampleGame(join(dropFolder, "copy-a"), "mv", "Twin", 7);
    const copyB = createSampleGame(join(dropFolder, "copy-b"), "mv", "Twin", 7);

    const service = await createLibraryService({ dataDir });
    const gameA = await service.registerByPath(copyA);
    const gameB = await service.registerByPath(copyB);

    const moved = join(dropFolder, "copy-moved");
    renameSync(copyA, moved);
    rmSync(copyB, { recursive: true, force: true });

    const scanResult = await service.scanDropFolder(dropFolder);
    expect(scanResult.autoRelinkedIds).toEqual([]);
    expect(scanResult.registeredIds).toEqual([]);
    expect(service.getGame(gameA.id)?.status).toBe("missing");
    expect(service.getGame(gameB.id)?.status).toBe("missing");

    expect(scanResult.pendingCandidates.length).toBe(1);
    const candidate = scanResult.pendingCandidates[0];
    expect(candidate?.reason).toBe("multiple_missing_matches");
    expect(candidate?.candidateGameIds.sort()).toEqual(
      [gameA.id, gameB.id].sort(),
    );

    await service.relinkGame({ gameId: gameB.id, folderPath: moved });
    expect(service.getGame(gameA.id)?.status).toBe("missing");
    expect(service.getGame(gameB.id)?.status).toBe("available");
    expect(service.getGame(gameB.id)?.folderPath).toBe(moved);
    expect(service.getPendingRelinkCandidates()).toEqual([]);
  });

  test("does NOT auto-relink when matching game is still available (R0008-3)", async () => {
    const dataDir = resolveDataDir({ overrideDir: makeTempDir("data") });
    const dropFolder = makeTempDir("drop");
    const existing = createSampleGame(
      join(dropFolder, "existing"),
      "mz",
      "Active",
      9,
    );

    const service = await createLibraryService({ dataDir });
    const game = await service.registerByPath(existing);

    const duplicate = createSampleGame(
      join(dropFolder, "duplicate"),
      "mz",
      "Active",
      9,
    );

    const result = await service.scanDropFolder(dropFolder);
    expect(result.autoRelinkedIds).toEqual([]);
    expect(result.registeredIds).toEqual([]);
    expect(service.getGame(game.id)?.folderPath).toBe(existing);
    expect(result.pendingCandidates.length).toBe(1);
    expect(result.pendingCandidates[0]).toMatchObject({
      folderPath: duplicate,
      reason: "matched_available_game",
      candidateGameIds: [game.id],
    });
  });

  test("does NOT auto-relink when 1 missing game matches 2 new folders simultaneously (R0008-3)", async () => {
    const dataDir = resolveDataDir({ overrideDir: makeTempDir("data") });
    const dropFolder = makeTempDir("drop");
    const original = createSampleGame(
      join(dropFolder, "original"),
      "mv",
      "Ambiguous",
      3,
    );

    const service = await createLibraryService({ dataDir });
    const game = await service.registerByPath(original);

    renameSync(original, join(dropFolder, "moved-1"));
    createSampleGame(join(dropFolder, "moved-2"), "mv", "Ambiguous", 3);

    const result = await service.scanDropFolder(dropFolder);
    expect(result.autoRelinkedIds).toEqual([]);
    expect(service.getGame(game.id)?.status).toBe("missing");
    expect(result.pendingCandidates.length).toBe(2);
    expect(
      result.pendingCandidates.every(
        (c) => c.reason === "multiple_missing_matches",
      ),
    ).toBe(true);
  });

  test("startDropFolderWatcher auto-registers a game added after startup", async () => {
    const dataDir = resolveDataDir({ overrideDir: makeTempDir("data") });
    const dropFolder = makeTempDir("watch-drop");
    const service = await createLibraryService({ dataDir });

    const watcher = await startDropFolderWatcher({
      dropFolder,
      libraryService: service,
      debounceMs: 15,
      pollIntervalMs: 40,
    });

    try {
      expect(service.listGames()).toEqual([]);
      createSampleGame(join(dropFolder, "watched-mv"), "mv", "Watched MV");
      const deadline = Date.now() + 1500;
      while (Date.now() < deadline && service.listGames().length === 0) {
        await new Promise((r) => setTimeout(r, 25));
      }
      expect(service.listGames().map((g) => g.title)).toEqual(["Watched MV"]);
    } finally {
      watcher.close();
    }
  });
});
