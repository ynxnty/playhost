import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export type RuleMappingEntry =
  | { status: "enforced"; check: string; description?: string }
  | { status: "planned"; issue: number; description?: string }
  | { status: "manual"; description?: string };

export interface AdrRule {
  id: string;
  file: string;
  status: string;
  text: string;
  markedManual: boolean;
}

export interface CheckResult {
  errors: string[];
  warnings: string[];
  summary: string;
}

export const REGISTERED_CHECKS = new Set<string>([
  "unit:readonly-game-folder",
  "unit:data-dir-only-storage",
  "ast-grep+unit:R0001-3",
  "unit:engine-enum-mv-mz",
  "ast-grep:R0002-2",
  "ast-grep:R0004-1",
  "unit:register-loopback-only",
  "ast-grep+pkg:R0004-3",
  "unit:missing-preserves-data",
  "ast-grep:R0006-1",
  "ast-grep+fixtures+unit:R0006-2",
  "unit:compat-patch-order",
  "ael+unit:R0006-4",
  "unit:game-id-storage-path",
  "ast-grep:R0008-2",
  "unit:fingerprint-relink-single-missing",
  "adr-coverage",
  "ci-workflow",
  "packages-layout",
  "package-boundaries",
  "contract-isolated",
  "unit:access-allowlist",
  "ast-grep+pkg:R0005-2",
  "ast-grep+unit:R0005-3",
  "unit:pin-lockout",
  "ast-grep:R0010-1",
  "ast-grep:R0010-2",
  "unit:settings-overlap",
  "ast-grep:R0012-1",
  "ael+ast-grep:R0012-2",
  "ael+ast-grep:R0012-3",
  "ael+cycles:R0014-4",
  "ast-grep:R0014-5",
  "ael+ast-grep:R0014-6",
  "ael:R0015-1",
  "ast-grep+unit:R0015-2",
  "ael:R0015-3",
  "e2e:save-sync-no-browser-storage",
  "ast-grep+unit:R0003-2",
  "ast-grep+e2e:R0003-3",
  "ast-grep+unit:R0003-4",
  "fixtures:no-real-game-or-mz",
  "fixtures:deterministic-assets",
  "ci-node-playwright-only",
  "ael+steiger:R0013-1",
  "ast-grep+steiger:R0013-2",
  "ast-grep+pkg:R0013-3",
  "ael+ast-grep+pkg:R0013-4",
  "ael+ast-grep:R0013-5",
  "ast-grep+pkg:R0013-6",
  "ast-grep+pkg:R0013-7",
  "ast-grep:R0013-8",
  "ael+ast-grep+unit:R0011-1",
  "ael+ast-grep+unit+e2e:R0011-2",
]);

function parseFrontmatterStatus(content: string): string {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match?.[1]) {
    return "unknown";
  }
  const statusLine = match[1].match(/^status:\s*(.+)$/m);
  return statusLine?.[1]?.trim().replace(/^["']|["']$/g, "") ?? "unknown";
}

function isSupersededOrDeprecated(status: string): boolean {
  return status.startsWith("superseded") || status.startsWith("deprecated");
}

function extractRulesSection(content: string): string {
  const lines = content.split(/\r?\n/);
  const headingIdx = lines.findIndex((line) =>
    /^##\s+検査可能なルール/.test(line),
  );
  if (headingIdx === -1) {
    return "";
  }
  const sectionLines: string[] = [];
  for (let i = headingIdx + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (/^##\s+/.test(line)) {
      break;
    }
    sectionLines.push(line);
  }
  return sectionLines.join("\n");
}

function extractAdrRules(adrDir: string): AdrRule[] {
  const files = readdirSync(adrDir)
    .filter((f) => f.endsWith(".md"))
    .sort();
  const rules: AdrRule[] = [];
  const rulePattern = /^- (R\d{4}-\d+)[：:](.*)$/gm;

  for (const file of files) {
    const content = readFileSync(join(adrDir, file), "utf8");
    const status = parseFrontmatterStatus(content);
    const rulesSection = extractRulesSection(content);
    for (const match of rulesSection.matchAll(rulePattern)) {
      const id = match[1];
      const text = (match[2] ?? "").trim();
      if (!id) continue;
      rules.push({
        id,
        file,
        status,
        text,
        markedManual: text.includes("手動"),
      });
    }
  }
  return rules;
}

export function checkAdrCoverage(options: {
  adrDir: string;
  rulesPath: string;
  registeredChecks: Set<string>;
}): CheckResult {
  const { adrDir, rulesPath, registeredChecks } = options;
  const errors: string[] = [];
  const warnings: string[] = [];

  const adrRules = extractAdrRules(adrDir);
  const adrRuleById = new Map<string, AdrRule>();
  for (const rule of adrRules) {
    if (adrRuleById.has(rule.id)) {
      errors.push(`Duplicate ADR rule ID ${rule.id} found in ${rule.file}`);
      continue;
    }
    adrRuleById.set(rule.id, rule);
  }

  const ruleMappings = JSON.parse(readFileSync(rulesPath, "utf8")) as Record<
    string,
    Partial<RuleMappingEntry>
  >;

  let acceptedCount = 0;
  let enforcedCount = 0;
  let plannedCount = 0;
  let manualCount = 0;

  for (const rule of adrRules) {
    if (isSupersededOrDeprecated(rule.status)) {
      if (Object.hasOwn(ruleMappings, rule.id)) {
        warnings.push(
          `[warn] ${rule.id} (${rule.file}, status: ${rule.status}) is still present in rules.json`,
        );
      }
      continue;
    }

    if (rule.status !== "accepted") {
      continue;
    }

    acceptedCount += 1;
    const entry = ruleMappings[rule.id];
    if (!entry) {
      if (rule.markedManual) {
        manualCount += 1;
        continue;
      }
      errors.push(
        `[R0009-1] Missing mapping for accepted rule ${rule.id} (${rule.file}): ${rule.text}`,
      );
      continue;
    }

    if (entry.status === "enforced") {
      enforcedCount += 1;
      if (
        typeof entry.check !== "string" ||
        !registeredChecks.has(entry.check)
      ) {
        errors.push(
          `[R0009-1] Rule ${rule.id} references unregistered check "${String(entry.check)}"`,
        );
      }
    } else if (entry.status === "planned") {
      plannedCount += 1;
      if (
        typeof entry.issue !== "number" ||
        !Number.isInteger(entry.issue) ||
        entry.issue <= 0
      ) {
        errors.push(
          `[R0009-1] Planned rule ${rule.id} must specify a positive integer "issue" number`,
        );
      }
    } else if (entry.status === "manual") {
      manualCount += 1;
    } else {
      errors.push(
        `[R0009-1] Rule ${rule.id} has invalid status "${String(entry.status)}"`,
      );
    }
  }

  for (const id of Object.keys(ruleMappings)) {
    if (!adrRuleById.has(id)) {
      errors.push(
        `[R0009-1] rules.json contains unknown rule ID ${id} (not found in any ADR)`,
      );
    }
  }

  const summary = `ADR coverage: ${acceptedCount} accepted rules (enforced: ${enforcedCount}, planned: ${plannedCount}, manual: ${manualCount})`;
  return { errors, warnings, summary };
}

if (import.meta.main) {
  const rootDir = resolve(import.meta.dir, "..", "..");
  const result = checkAdrCoverage({
    adrDir: join(rootDir, "docs", "adr"),
    rulesPath: join(rootDir, "scripts", "checks", "rules.json"),
    registeredChecks: REGISTERED_CHECKS,
  });

  for (const warning of result.warnings) {
    console.warn(warning);
  }
  if (result.errors.length > 0) {
    for (const error of result.errors) {
      console.error(error);
    }
    process.exit(1);
  }
  console.log(result.summary);
}
