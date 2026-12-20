import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkHostCycles } from "./check-cycles";

const tempDirs: string[] = [];

function makeHostDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "playhost-cycles-"));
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

describe("checkHostCycles (R0014-4)", () => {
  test("passes for acyclic module graph and ignores type-only cycles", () => {
    const hostSrc = makeHostDir();
    mkdirSync(join(hostSrc, "a"), { recursive: true });
    mkdirSync(join(hostSrc, "b"), { recursive: true });
    writeFileSync(
      join(hostSrc, "a", "index.ts"),
      `import { b } from "../b";\nexport type A = { id: string };\nexport const a = b;\n`,
    );
    writeFileSync(
      join(hostSrc, "b", "index.ts"),
      `import type { A } from "../a";\nexport const b = 1;\nexport type B = A;\n`,
    );
    expect(checkHostCycles({ hostSrcDir: hostSrc }).errors).toEqual([]);
  });

  test("fails on cross-module and intra-module value cycles", () => {
    const hostSrc = makeHostDir();
    mkdirSync(join(hostSrc, "library"), { recursive: true });
    mkdirSync(join(hostSrc, "delivery"), { recursive: true });
    writeFileSync(
      join(hostSrc, "library", "index.ts"),
      `import { serve } from "../delivery";\nexport const lib = serve;\n`,
    );
    writeFileSync(
      join(hostSrc, "delivery", "index.ts"),
      `import { lib } from "../library";\nexport const serve = lib;\n`,
    );
    const result = checkHostCycles({ hostSrcDir: hostSrc });
    expect(result.errors.some((e) => e.includes("R0014-4"))).toBe(true);
    expect(result.errors.some((e) => e.includes("library/index.ts"))).toBe(
      true,
    );
  });
});
