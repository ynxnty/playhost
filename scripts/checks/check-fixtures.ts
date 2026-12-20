import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { verifyTestGameAssets } from "../generate-test-game-assets";

export interface CheckResult {
  errors: string[];
  warnings: string[];
  summary: string;
}

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "test-results",
  "playwright-report",
]);

const FORBIDDEN_ANYWHERE_PATTERN = /^rmmz_.*\.js$/i;
const FORBIDDEN_GAME_DATA_EXTENSIONS = new Set([
  ".rpgmvp",
  ".rpgmvo",
  ".rpgmvm",
  ".png_",
  ".ogg_",
  ".m4a_",
  ".rpgsave",
  ".rmmzsave",
  ".rpgproject",
  ".rmmzproject",
]);
const FORBIDDEN_GAME_DATA_FILENAMES = new Set([
  "rpg_core.js",
  "rpg_managers.js",
  "rpg_objects.js",
  "rpg_scenes.js",
  "rpg_sprites.js",
  "rpg_windows.js",
  "system.json",
  "actors.json",
  "classes.json",
  "skills.json",
  "items.json",
  "weapons.json",
  "armors.json",
  "enemies.json",
  "troops.json",
  "states.json",
  "animations.json",
  "tilesets.json",
  "commonevents.json",
  "mapinfos.json",
]);
const FORBIDDEN_MAP_JSON_PATTERN = /^map\d{3}\.json$/i;

function isIgnoredDir(relPath: string, name: string): boolean {
  if (IGNORED_DIRS.has(name)) {
    return true;
  }
  return /^packages\/[^/]+\/dist$/.test(relPath);
}

function walkFiles(rootDir: string, currentDir: string, out: string[]): void {
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = join(currentDir, entry.name);
    const relPath = relative(rootDir, fullPath).replace(/\\/g, "/");
    if (entry.isDirectory()) {
      if (isIgnoredDir(relPath, entry.name)) {
        continue;
      }
      walkFiles(rootDir, fullPath, out);
      continue;
    }
    if (entry.isFile() || entry.isSymbolicLink()) {
      out.push(relPath);
    }
  }
}

export function checkFixtures(options: { rootDir: string }): CheckResult {
  const { rootDir } = options;
  const errors: string[] = [];
  const fixturePrefix = "fixtures/mv-test-game/";
  const files: string[] = [];
  walkFiles(rootDir, rootDir, files);

  for (const relPath of files) {
    const baseName = relPath.split("/").pop() ?? relPath;
    const lowerBase = baseName.toLowerCase();
    const dotIdx = lowerBase.lastIndexOf(".");
    const ext = dotIdx === -1 ? "" : lowerBase.slice(dotIdx);

    if (FORBIDDEN_ANYWHERE_PATTERN.test(baseName)) {
      errors.push(
        `[R0009-3] MZ core script must never be committed: ${relPath}`,
      );
      continue;
    }

    if (relPath.startsWith(fixturePrefix)) {
      continue;
    }

    if (
      !relPath.startsWith("fixtures/") &&
      (lowerBase === "patch.json" || lowerBase.endsWith(".patch.json"))
    ) {
      errors.push(
        `[R0006-2] Game patch file must not exist outside fixtures/ or data directory: ${relPath}`,
      );
      continue;
    }

    if (
      FORBIDDEN_GAME_DATA_EXTENSIONS.has(ext) ||
      FORBIDDEN_GAME_DATA_FILENAMES.has(lowerBase) ||
      FORBIDDEN_MAP_JSON_PATTERN.test(lowerBase)
    ) {
      errors.push(
        `[R0009-3] Game data file found outside fixtures/mv-test-game/: ${relPath}`,
      );
    }
  }

  const licensePath = join(
    rootDir,
    "fixtures",
    "mv-test-game",
    "LICENSE.mv-corescript",
  );
  if (!existsSync(licensePath)) {
    errors.push(
      "[R0009-3] Missing fixtures/mv-test-game/LICENSE.mv-corescript",
    );
  } else {
    const licenseText = readFileSync(licensePath, "utf8");
    if (!licenseText.includes("MIT License")) {
      errors.push(
        "[R0009-3] fixtures/mv-test-game/LICENSE.mv-corescript must contain MIT License",
      );
    }
  }

  const assetResult = verifyTestGameAssets(
    join(rootDir, "fixtures", "mv-test-game"),
  );
  errors.push(...assetResult.errors);

  return {
    errors,
    warnings: [],
    summary: `Fixture hygiene check: verified R0006-2, R0009-3, and R0009-4 under ${rootDir}`,
  };
}

if (import.meta.main) {
  const rootDir = resolve(import.meta.dir, "..", "..");
  const result = checkFixtures({ rootDir });
  if (result.errors.length > 0) {
    for (const error of result.errors) {
      console.error(error);
    }
    process.exit(1);
  }
  console.log(result.summary);
}
