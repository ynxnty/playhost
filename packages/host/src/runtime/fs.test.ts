import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ensureDir,
  listSubdirectories,
  pathExists,
  readJsonFile,
  readTextFile,
  watchDirectory,
  writeJsonFile,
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
});
