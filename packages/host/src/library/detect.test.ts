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
import { GameEngineSchema } from "@playhost/contract";
import {
  detectGameEngine,
  InvalidGameFolderError,
  UnsupportedEngineError,
} from "./detect";

const tempDirs: string[] = [];

function makeDir(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), `playhost-detect-${name}-`));
  tempDirs.push(dir);
  return realpathSync(dir);
}

function writeSampleFile(root: string, relPath: string, content = "{}"): void {
  const fullPath = join(root, relPath);
  mkdirSync(join(fullPath, ".."), { recursive: true });
  writeFileSync(fullPath, content, "utf8");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("detectGameEngine (R0002-1, R0002-2)", () => {
  test("GameEngineSchema contains strictly mv and mz", () => {
    expect([...GameEngineSchema.options].sort()).toEqual(["mv", "mz"]);
  });

  test("detects MV folder with www/ subdirectory", () => {
    const dir = makeDir("mv-www");
    writeSampleFile(dir, "www/index.html", "<html></html>");
    writeSampleFile(dir, "www/js/rpg_core.js", "// mv");
    writeSampleFile(dir, "www/data/System.json", '{"gameTitle":"MV WWW"}');

    expect(detectGameEngine(dir)).toEqual({
      engine: "mv",
      folderPath: dir,
      contentRootPath: join(dir, "www"),
    });
  });

  test("detects MV folder without www/ subdirectory", () => {
    const dir = makeDir("mv-flat");
    writeSampleFile(dir, "index.html", "<html></html>");
    writeSampleFile(dir, "js/rpg_core.js", "// mv");
    writeSampleFile(dir, "data/System.json", '{"gameTitle":"MV Flat"}');

    expect(detectGameEngine(dir)).toEqual({
      engine: "mv",
      folderPath: dir,
      contentRootPath: dir,
    });
  });

  test("detects MZ folder", () => {
    const dir = makeDir("mz");
    writeSampleFile(dir, "index.html", "<html></html>");
    writeSampleFile(dir, "js/rmmz_core.js", "// mz");
    writeSampleFile(dir, "data/System.json", '{"gameTitle":"MZ Sample"}');

    expect(detectGameEngine(dir)).toEqual({
      engine: "mz",
      folderPath: dir,
      contentRootPath: dir,
    });
  });

  test("rejects missing path and non-directory file path", () => {
    const dir = makeDir("file");
    const filePath = join(dir, "not-a-dir.txt");
    writeFileSync(filePath, "hi", "utf8");

    expect(() => detectGameEngine(join(dir, "missing"))).toThrow(
      InvalidGameFolderError,
    );
    expect(() => detectGameEngine(filePath)).toThrow(InvalidGameFolderError);
  });

  test("rejects non-MV/MZ folders and incomplete MV/MZ structures", () => {
    const empty = makeDir("empty");
    expect(() => detectGameEngine(empty)).toThrow(UnsupportedEngineError);

    const otherEngine = makeDir("other");
    writeSampleFile(otherEngine, "Game.exe", "binary");
    writeSampleFile(otherEngine, "Data/BasicData/Game.dat", "dat");
    expect(() => detectGameEngine(otherEngine)).toThrow(UnsupportedEngineError);

    const missingSystem = makeDir("incomplete");
    writeSampleFile(missingSystem, "index.html", "<html></html>");
    writeSampleFile(missingSystem, "js/rpg_core.js", "// mv");
    expect(() => detectGameEngine(missingSystem)).toThrow(
      UnsupportedEngineError,
    );

    // Directories masquerading as required files must be rejected.
    const fakeFiles = makeDir("fake-files");
    mkdirSync(join(fakeFiles, "index.html"), { recursive: true });
    mkdirSync(join(fakeFiles, "js", "rpg_core.js"), { recursive: true });
    mkdirSync(join(fakeFiles, "data", "System.json"), { recursive: true });
    expect(() => detectGameEngine(fakeFiles)).toThrow(UnsupportedEngineError);

    // MZ core script nested under www/ is not a valid MZ layout.
    const mzWww = makeDir("mz-www");
    writeSampleFile(mzWww, "www/index.html", "<html></html>");
    writeSampleFile(mzWww, "www/js/rmmz_core.js", "// mz");
    writeSampleFile(mzWww, "www/data/System.json", '{"gameTitle":"Bad MZ"}');
    expect(() => detectGameEngine(mzWww)).toThrow(UnsupportedEngineError);
  });
});
