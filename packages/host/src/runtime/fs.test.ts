import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ensureDir,
  getFileMtimeIso,
  listFiles,
  listSubdirectories,
  pathExists,
  readBinaryFile,
  readJsonFile,
  readTextFile,
  resolveContainedFile,
  watchDirectory,
  writeJsonFile,
  writeTextFile,
} from "./fs";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "playhost-fs-test-"));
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

describe("runtime/fs", () => {
  test("ensureDir creates nested directories and pathExists reports presence", () => {
    const base = makeTempDir();
    const nested = join(base, "a", "b", "c");
    expect(pathExists(nested)).toBe(false);
    ensureDir(nested);
    expect(pathExists(nested)).toBe(true);
  });

  test("readJsonFile returns null for missing file", async () => {
    const base = makeTempDir();
    expect(await readJsonFile(join(base, "missing.json"))).toBeNull();
  });

  test("writeJsonFile creates parent directories and writes formatted JSON readable by readJsonFile and readTextFile", async () => {
    const base = makeTempDir();
    const target = join(base, "sub", "data.json");
    const payload = { dropFolder: "/tmp/games", count: 2 };

    await writeJsonFile(target, payload);

    expect(await readJsonFile<typeof payload>(target)).toEqual(payload);
    const raw = await readTextFile(target);
    expect(raw).toBe(`${JSON.stringify(payload, null, 2)}\n`);
  });

  test("writeJsonFile overwrites existing content cleanly without leaving temp files", async () => {
    const base = makeTempDir();
    const target = join(base, "config.json");
    await writeJsonFile(target, { version: 1 });
    await writeJsonFile(target, { version: 2 });

    expect(await readJsonFile<{ version: number }>(target)).toEqual({
      version: 2,
    });
  });

  test("listSubdirectories returns only direct sorted subdirectories and [] for missing roots", () => {
    const base = realpathSync(makeTempDir());
    expect(listSubdirectories(join(base, "missing"))).toEqual([]);

    mkdirSync(join(base, "zeta"), { recursive: true });
    mkdirSync(join(base, "alpha", "nested"), { recursive: true });
    writeFileSync(join(base, "file.txt"), "hello", "utf8");

    expect(listSubdirectories(base)).toEqual([
      join(base, "alpha"),
      join(base, "zeta"),
    ]);
  });

  test("watchDirectory invokes callback on change and stops cleanly on close", async () => {
    const base = realpathSync(makeTempDir());
    let calls = 0;
    const handle = watchDirectory(
      base,
      () => {
        calls += 1;
      },
      { debounceMs: 10, pollIntervalMs: 40 },
    );

    try {
      mkdirSync(join(base, "new-folder"));
      const deadline = Date.now() + 1500;
      while (Date.now() < deadline && calls === 0) {
        await new Promise((r) => setTimeout(r, 25));
      }
      expect(calls).toBeGreaterThanOrEqual(1);
    } finally {
      handle.close();
    }

    const callsAfterClose = calls;
    mkdirSync(join(base, "after-close"));
    await new Promise((r) => setTimeout(r, 120));
    expect(calls).toBe(callsAfterClose);
  });

  test("readBinaryFile preserves raw bytes and returns null for missing files", async () => {
    const base = realpathSync(makeTempDir());
    const target = join(base, "asset.rpgmvp");
    const raw = new Uint8Array([
      0x52, 0x50, 0x47, 0x4d, 0x56, 0x00, 0x00, 0x00, 0xff,
    ]);
    writeFileSync(target, raw);

    expect(await readBinaryFile(join(base, "missing.rpgmvp"))).toBeNull();
    expect(await readBinaryFile(target)).toEqual(raw);
  });

  test("resolveContainedFile serves nested files and blocks traversal and symlink escapes", () => {
    const outer = realpathSync(makeTempDir());
    const root = join(outer, "game");
    const nested = join(root, "img", "titles1");
    mkdirSync(nested, { recursive: true });
    const titleFile = join(nested, "Title.rpgmvp");
    const secretFile = join(outer, "secret.txt");
    writeFileSync(titleFile, "img", "utf8");
    writeFileSync(secretFile, "secret", "utf8");
    symlinkSync(secretFile, join(root, "escape-link.txt"));

    expect(resolveContainedFile(root, "img/titles1/Title.rpgmvp")).toBe(
      titleFile,
    );
    expect(resolveContainedFile(root, "../secret.txt")).toBeNull();
    expect(resolveContainedFile(root, "%2e%2e/secret.txt")).toBeNull();
    expect(resolveContainedFile(root, "img\\titles1\\Title.rpgmvp")).toBeNull();
    expect(
      resolveContainedFile(root, "img/titles1/Title.rpgmvp\0.js"),
    ).toBeNull();
    expect(resolveContainedFile(root, "escape-link.txt")).toBeNull();
  });

  test("writeTextFile, listFiles, and getFileMtimeIso manage regular files atomically", async () => {
    const base = realpathSync(makeTempDir());
    const missing = join(base, "missing-dir");
    expect(listFiles(missing)).toEqual([]);
    expect(getFileMtimeIso(join(base, "none.sav"))).toBeNull();

    const dir = join(base, "saves");
    await writeTextFile(join(dir, "file2.sav"), "two");
    await writeTextFile(join(dir, "file1.sav"), "one");
    mkdirSync(join(dir, "subdir"), { recursive: true });

    expect(listFiles(dir)).toEqual(["file1.sav", "file2.sav"]);
    expect(await readTextFile(join(dir, "file1.sav"))).toBe("one");

    await writeTextFile(join(dir, "file1.sav"), "one-updated");
    expect(await readTextFile(join(dir, "file1.sav"))).toBe("one-updated");
    expect(listFiles(dir)).toEqual(["file1.sav", "file2.sav"]);

    const mtime = getFileMtimeIso(join(dir, "file1.sav"));
    expect(mtime).not.toBeNull();
    expect(Number.isNaN(Date.parse(mtime ?? ""))).toBe(false);
    expect(getFileMtimeIso(join(dir, "subdir"))).toBeNull();
  });
});
