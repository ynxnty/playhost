import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveDataDir, resolveLibraryFilePath } from "../runtime";
import { UnsupportedEngineError } from "./detect";
import {
  AlreadyRegisteredError,
  createLibraryService,
  GameFolderOverlapError,
} from "./store";

const tempDirs: string[] = [];
const readOnlyRoots: string[] = [];

function makeTempDir(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `playhost-library-${label}-`));
  tempDirs.push(dir);
  return realpathSync(dir);
}

function createSampleGame(
  root: string,
  engine: "mv-www" | "mv" | "mz",
  title: string,
  versionId = 1,
): string {
  const contentRoot = engine === "mv-www" ? join(root, "www") : root;
  mkdirSync(join(contentRoot, "js"), { recursive: true });
  mkdirSync(join(contentRoot, "data"), { recursive: true });
  writeFileSync(join(contentRoot, "index.html"), "<html></html>", "utf8");
  writeFileSync(
    join(contentRoot, "js", engine === "mz" ? "rmmz_core.js" : "rpg_core.js"),
    "// core",
    "utf8",
  );
  writeFileSync(
    join(contentRoot, "data", "System.json"),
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

function setTreeMode(dir: string, dirMode: number, fileMode: number): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      setTreeMode(full, dirMode, fileMode);
      chmodSync(full, dirMode);
    } else {
      chmodSync(full, fileMode);
    }
  }
  chmodSync(dir, dirMode);
}

function snapshotTree(dir: string, prefix = ""): string[] {
  const items: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    items.push(entry.isDirectory() ? `${rel}/` : rel);
    if (entry.isDirectory()) {
      items.push(...snapshotTree(join(dir, entry.name), rel));
    }
  }
  return items;
}

afterEach(() => {
  while (readOnlyRoots.length > 0) {
    const dir = readOnlyRoots.pop();
    if (dir && existsSync(dir)) {
      setTreeMode(dir, 0o755, 0o644);
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("createLibraryService (R0001-1, R0001-2, R0008-2)", () => {
  test("registers MV (www/ and flat) and MZ games and persists them in library.json", async () => {
    const dataDir = resolveDataDir({ overrideDir: makeTempDir("data") });
    const mvWww = createSampleGame(makeTempDir("mv-www"), "mv-www", "MV WWW");
    const mvFlat = createSampleGame(makeTempDir("mv-flat"), "mv", "MV Flat");
    const mz = createSampleGame(makeTempDir("mz"), "mz", "MZ Game");

    const service = await createLibraryService({
      dataDir,
      now: () => "2026-12-20T00:00:00.000Z",
    });

    const g1 = await service.registerByPath(mvWww);
    const g2 = await service.registerByPath(mvFlat);
    const g3 = await service.registerByPath(mz);

    expect(g1.engine).toBe("mv");
    expect(g1.contentRootPath).toBe(join(mvWww, "www"));
    expect(g2.engine).toBe("mv");
    expect(g3.engine).toBe("mz");
    expect(new Set([g1.id, g2.id, g3.id]).size).toBe(3);

    expect(existsSync(resolveLibraryFilePath(dataDir))).toBe(true);

    const reloaded = await createLibraryService({ dataDir });
    expect(reloaded.listGames().length).toBe(3);
    expect(reloaded.getGame(g1.id)?.title).toBe("MV WWW");
  });

  test("rejects non-MV/MZ folders without creating library.json", async () => {
    const dataDir = resolveDataDir({ overrideDir: makeTempDir("data") });
    const nonGame = makeTempDir("not-a-game");
    const service = await createLibraryService({ dataDir });

    await expect(service.registerByPath(nonGame)).rejects.toThrow(
      UnsupportedEngineError,
    );
    expect(existsSync(resolveLibraryFilePath(dataDir))).toBe(false);
  });

  test("rejects duplicate registration of the same folder and assigns distinct IDs to separate copies", async () => {
    const dataDir = resolveDataDir({ overrideDir: makeTempDir("data") });
    const copyA = createSampleGame(makeTempDir("copy-a"), "mz", "Same Title");
    const copyB = createSampleGame(makeTempDir("copy-b"), "mz", "Same Title");
    const service = await createLibraryService({ dataDir });

    const gameA = await service.registerByPath(copyA);
    await expect(service.registerByPath(copyA)).rejects.toThrow(
      AlreadyRegisteredError,
    );

    const gameB = await service.registerByPath(copyB);
    expect(gameB.id).not.toBe(gameA.id);
  });

  test("registers a strictly read-only game folder without writing to it (R0001-1)", async () => {
    const dataDir = resolveDataDir({ overrideDir: makeTempDir("data") });
    const gameDir = createSampleGame(makeTempDir("readonly"), "mv-www", "RO");
    const before = snapshotTree(gameDir);
    setTreeMode(gameDir, 0o555, 0o444);
    readOnlyRoots.push(gameDir);

    const service = await createLibraryService({ dataDir });
    const registered = await service.registerByPath(gameDir);

    expect(registered.title).toBe("RO");
    expect(snapshotTree(gameDir)).toEqual(before);
  });

  test("rejects registering a folder overlapping dataDir and duplicate www/ root (R0001-2)", async () => {
    const parent = makeTempDir("overlap-parent");
    const dataDir = resolveDataDir({ overrideDir: join(parent, "data") });
    createSampleGame(parent, "mz", "Encloses Data");

    const mvWww = createSampleGame(makeTempDir("dup-www"), "mv-www", "Dup MV");
    const service = await createLibraryService({ dataDir });

    await expect(service.registerByPath(parent)).rejects.toThrow(
      GameFolderOverlapError,
    );

    await service.registerByPath(mvWww);
    await expect(service.registerByPath(join(mvWww, "www"))).rejects.toThrow(
      AlreadyRegisteredError,
    );
  });

  test("markGamePlayed updates and persists lastPlayedAt without mutating game folder", async () => {
    const dataDir = resolveDataDir({ overrideDir: makeTempDir("data") });
    const gameDir = createSampleGame(makeTempDir("played"), "mv-www", "Played");
    const before = snapshotTree(gameDir);
    let currentIso = "2026-12-20T10:00:00.000Z";
    const service = await createLibraryService({
      dataDir,
      now: () => currentIso,
    });

    const registered = await service.registerByPath(gameDir);
    expect(registered.lastPlayedAt).toBeNull();

    currentIso = "2026-12-20T12:34:56.000Z";
    const updated = await service.markGamePlayed(registered.id);
    expect(updated?.lastPlayedAt).toBe("2026-12-20T12:34:56.000Z");
    expect(await service.markGamePlayed("nonexistent-id")).toBeUndefined();

    // Reload from disk to confirm persistence.
    const reloaded = await createLibraryService({ dataDir });
    expect(reloaded.getGame(registered.id)?.lastPlayedAt).toBe(
      "2026-12-20T12:34:56.000Z",
    );
    expect(snapshotTree(gameDir)).toEqual(before);
  });
});
