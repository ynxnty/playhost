import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkAdrCoverage } from "./check-coverage";

const tempDirs: string[] = [];

function createFixture(
  adrs: Record<string, string>,
  rules: Record<string, unknown>,
): { adrDir: string; rulesPath: string } {
  const dir = mkdtempSync(join(tmpdir(), "playhost-ael-coverage-"));
  tempDirs.push(dir);
  for (const [name, content] of Object.entries(adrs)) {
    const withSection = content.includes("## 検査可能なルール")
      ? content
      : content.replace(/(---\n)/, "$1## 検査可能なルール（AEL 化の候補）\n");
    writeFileSync(join(dir, name), withSection, "utf8");
  }
  const rulesPath = join(dir, "rules.json");
  writeFileSync(rulesPath, JSON.stringify(rules, null, 2), "utf8");
  return { adrDir: dir, rulesPath };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("checkAdrCoverage", () => {
  test("passes when all accepted ADR rules are mapped (enforced, planned, or manual)", () => {
    const fixture = createFixture(
      {
        "0001-sample.md": [
          "---",
          "status: accepted",
          "---",
          "## 検査可能なルール（AEL 化の候補）",
          "- R0001-1：自動検査ルール",
          "- R0001-2：あとで検査するルール",
          "- R0001-3：リポジトリ設定で確認（手動）",
        ].join("\n"),
      },
      {
        "R0001-1": { status: "enforced", check: "sample-check" },
        "R0001-2": { status: "planned", issue: 2 },
      },
    );

    const result = checkAdrCoverage({
      adrDir: fixture.adrDir,
      rulesPath: fixture.rulesPath,
      registeredChecks: new Set(["sample-check"]),
    });

    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  test("fails when an accepted ADR rule is missing from rules.json and not marked 手動", () => {
    const fixture = createFixture(
      {
        "0009-sample.md": [
          "---",
          "status: accepted",
          "---",
          "- R9999-1：架空のルール",
        ].join("\n"),
      },
      {},
    );

    const result = checkAdrCoverage({
      adrDir: fixture.adrDir,
      rulesPath: fixture.rulesPath,
      registeredChecks: new Set(),
    });

    expect(result.errors.length).toBe(1);
    expect(result.errors[0]).toContain("R9999-1");
    expect(result.errors[0]).toContain("0009-sample.md");
  });

  test("excludes superseded and deprecated ADR rules from errors and warns if still mapped", () => {
    const fixture = createFixture(
      {
        "0007-old.md": [
          "---",
          "status: superseded by ADR-0012",
          "---",
          "- R0007-1：古いルール1",
          "- R0007-2：古いルール2",
        ].join("\n"),
        "0008-dep.md": [
          "---",
          "status: deprecated",
          "---",
          "- R0008-1：非推奨ルール",
        ].join("\n"),
      },
      {
        "R0007-1": { status: "manual" },
      },
    );

    const result = checkAdrCoverage({
      adrDir: fixture.adrDir,
      rulesPath: fixture.rulesPath,
      registeredChecks: new Set(),
    });

    expect(result.errors).toEqual([]);
    expect(result.warnings.length).toBe(1);
    expect(result.warnings[0]).toContain("R0007-1");
  });

  test("fails when an enforced rule references an unregistered check", () => {
    const fixture = createFixture(
      {
        "0001-sample.md": [
          "---",
          "status: accepted",
          "---",
          "- R0001-1：自動検査ルール",
        ].join("\n"),
      },
      {
        "R0001-1": { status: "enforced", check: "missing-check" },
      },
    );

    const result = checkAdrCoverage({
      adrDir: fixture.adrDir,
      rulesPath: fixture.rulesPath,
      registeredChecks: new Set(["existing-check"]),
    });

    expect(result.errors.length).toBe(1);
    expect(result.errors[0]).toContain("R0001-1");
    expect(result.errors[0]).toContain("missing-check");
  });

  test("fails when a planned rule does not have a positive integer issue number", () => {
    const fixture = createFixture(
      {
        "0001-sample.md": [
          "---",
          "status: accepted",
          "---",
          "- R0001-1：予定ルール1",
          "- R0001-2：予定ルール2",
        ].join("\n"),
      },
      {
        "R0001-1": { status: "planned" },
        "R0001-2": { status: "planned", issue: 0 },
      },
    );

    const result = checkAdrCoverage({
      adrDir: fixture.adrDir,
      rulesPath: fixture.rulesPath,
      registeredChecks: new Set(),
    });

    expect(result.errors.length).toBe(2);
    expect(result.errors[0]).toContain("R0001-1");
    expect(result.errors[1]).toContain("R0001-2");
  });

  test("fails when rules.json contains a rule ID not present in any ADR", () => {
    const fixture = createFixture(
      {
        "0001-sample.md": [
          "---",
          "status: accepted",
          "---",
          "## 検査可能なルール（AEL 化の候補）",
        ].join("\n"),
      },
      {
        "R0099-9": { status: "manual" },
      },
    );

    const result = checkAdrCoverage({
      adrDir: fixture.adrDir,
      rulesPath: fixture.rulesPath,
      registeredChecks: new Set(),
    });

    expect(result.errors.length).toBe(1);
    expect(result.errors[0]).toContain("R0099-9");
  });

  test("ignores rule-like bullets outside the 検査可能なルール section and strips status quotes", () => {
    const fixture = createFixture(
      {
        "0001-sample.md": [
          "---",
          'status: "accepted"',
          "---",
          "## 背景",
          "- R8888-1：本文中の例示",
          "## 検査可能なルール（AEL 化の候補）",
          "- R0001-1：実際のルール",
        ].join("\n"),
      },
      {
        "R0001-1": { status: "manual" },
      },
    );

    const result = checkAdrCoverage({
      adrDir: fixture.adrDir,
      rulesPath: fixture.rulesPath,
      registeredChecks: new Set(),
    });

    expect(result.errors).toEqual([]);
  });
});
