import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { verifyTestGameAssets } from "../scripts/generate-test-game-assets";

export interface CheckResult {
  errors: string[];
  warnings: string[];
  summary: string;
}

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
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
]);
const FORBIDDEN_GAME_DATA_FILENAMES = new Set([
  "rpg_core.js",
  "rpg_managers.js",
  "system.json",
  "map001.json",
]);

function walkFiles(rootDir: string, currentDir: string, out: string[]): void {
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) {
        continue;
      }
      walkFiles(rootDir, join(currentDir, entry.name), out);
      continue;
    }
    if (entry.isFile()) {
      out.push(
        relative(rootDir, join(currentDir, entry.name)).replace(/\\/g, "/"),
      );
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
      FORBIDDEN_GAME_DATA_EXTENSIONS.has(ext) ||
      FORBIDDEN_GAME_DATA_FILENAMES.has(lowerBase)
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
    summary: `Fixture hygiene check: verified R0009-3 and R0009-4 under ${rootDir}`,
  };
}

if (import.meta.main) {
  const rootDir = resolve(import.meta.dir, "..");
  const result = checkFixtures({ rootDir });
  if (result.errors.length > 0) {
    for (const error of result.errors) {
      console.error(error);
    }
    process.exit(1);
  }
  console.log(result.summary);
}
