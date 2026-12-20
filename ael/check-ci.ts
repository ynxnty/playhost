import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export interface CheckResult {
  errors: string[];
  warnings: string[];
  summary: string;
}

function extractTopLevelSection(content: string, key: string): string {
  const lines = content.split(/\r?\n/);
  const keyPattern = new RegExp(`^${key}:\\s*(?:#.*)?$`);
  const startIdx = lines.findIndex((line) => keyPattern.test(line));
  if (startIdx === -1) {
    return "";
  }
  const sectionLines: string[] = [];
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (/^\S/.test(line)) {
      break;
    }
    sectionLines.push(line);
  }
  return sectionLines.join("\n");
}

function extractIndentedSubBlock(
  section: string,
  indentSpaces: number,
  key: string,
): string | null {
  const lines = section.split(/\r?\n/);
  const prefix = " ".repeat(indentSpaces);
  const startPattern = new RegExp(`^${prefix}${key}:\\s*`);
  const siblingPattern = new RegExp(`^${prefix}\\S`);
  const startIdx = lines.findIndex((line) => startPattern.test(line));
  if (startIdx === -1) {
    return null;
  }
  const blockLines: string[] = [];
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (line.trim() !== "" && siblingPattern.test(line)) {
      break;
    }
    blockLines.push(line);
  }
  return blockLines.join("\n");
}

function stripComment(line: string): string {
  return line.replace(/\s+#.*$/, "").trim();
}

function hasPushToMain(onSection: string): boolean {
  const pushBlock = extractIndentedSubBlock(onSection, 2, "push");
  if (pushBlock === null) {
    return false;
  }
  const lines = pushBlock
    .split(/\r?\n/)
    .map(stripComment)
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  const branchesIdx = lines.findIndex((l) => l.startsWith("branches:"));
  if (branchesIdx === -1) {
    // No branches filter means push triggers on all branches including main.
    return true;
  }
  const branchesLine = lines[branchesIdx] ?? "";
  const inlineMatch = branchesLine.match(/^branches:\s*\[([^\]]*)\]$/);
  if (inlineMatch?.[1] !== undefined) {
    const items = inlineMatch[1]
      .split(",")
      .map((s) => s.trim().replace(/^["']|["']$/g, ""));
    return items.includes("main");
  }
  for (let i = branchesIdx + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (!line.startsWith("-")) {
      break;
    }
    const item = line
      .slice(1)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (item === "main") {
      return true;
    }
  }
  return false;
}

function findJobBlockRunningAel(jobsSection: string): string | null {
  const lines = jobsSection.split(/\r?\n/);
  const jobNames: string[] = [];
  for (const line of lines) {
    const match = line.match(/^ {2}([A-Za-z0-9_-]+):\s*(?:#.*)?$/);
    if (match?.[1]) {
      jobNames.push(match[1]);
    }
  }
  for (const name of jobNames) {
    const body = extractIndentedSubBlock(jobsSection, 2, name);
    if (body && /(?:^|\s)run:\s*(?:\.\/)?AEL\.sh(?:\s|$)/m.test(body)) {
      return body;
    }
  }
  return null;
}

export function checkCiWorkflow(options: {
  workflowPath: string;
}): CheckResult {
  const { workflowPath } = options;
  const errors: string[] = [];

  if (!existsSync(workflowPath)) {
    return {
      errors: [`[R0009-2] CI workflow file not found: ${workflowPath}`],
      warnings: [],
      summary: "CI workflow check failed",
    };
  }

  const content = readFileSync(workflowPath, "utf8");
  const onSection = extractTopLevelSection(content, "on");
  const jobsSection = extractTopLevelSection(content, "jobs");

  if (!/^\s{2}pull_request:/m.test(onSection)) {
    errors.push("[R0009-2] CI workflow must trigger on pull_request");
  }
  if (!hasPushToMain(onSection)) {
    errors.push("[R0009-2] CI workflow must trigger on push to main");
  }

  const aelJobBlock = findJobBlockRunningAel(jobsSection);
  if (!aelJobBlock) {
    errors.push("[R0009-2] CI workflow must have a job that executes ./AEL.sh");
  } else {
    if (/continue-on-error:\s*true\b/.test(aelJobBlock)) {
      errors.push(
        "[R0009-2] The job running AEL.sh must not set continue-on-error: true",
      );
    }
    if (/run:\s*(?:\.\/)?AEL\.sh[^\n]*\|\|\s*true\b/.test(aelJobBlock)) {
      errors.push(
        "[R0009-2] The step running AEL.sh must not swallow failures with `|| true`",
      );
    }
  }

  return {
    errors,
    warnings: [],
    summary: `CI workflow check: verified ${workflowPath} (R0009-2)`,
  };
}

if (import.meta.main) {
  const rootDir = resolve(import.meta.dir, "..");
  const result = checkCiWorkflow({
    workflowPath: join(rootDir, ".github", "workflows", "ci.yml"),
  });

  if (result.errors.length > 0) {
    for (const error of result.errors) {
      console.error(error);
    }
    process.exit(1);
  }
  console.log(result.summary);
}
