import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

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

function findJobNames(jobsSection: string): string[] {
  const jobNames: string[] = [];
  for (const line of jobsSection.split(/\r?\n/)) {
    const match = line.match(/^ {2}([A-Za-z0-9_-]+):\s*(?:#.*)?$/);
    if (match?.[1]) {
      jobNames.push(match[1]);
    }
  }
  return jobNames;
}

function findJobBlockRunningAel(jobsSection: string): {
  name: string;
  body: string;
  commands: string[];
} | null {
  for (const name of findJobNames(jobsSection)) {
    const body = extractIndentedSubBlock(jobsSection, 2, name);
    if (!body) continue;
    const commands = extractRunCommandsFromJob(body);
    if (commands.some((cmd) => /\bael\s+check\b/.test(cmd))) {
      return { name, body, commands };
    }
  }
  return null;
}

function extractRunCommandsFromJob(jobBody: string): string[] {
  const lines = jobBody.split(/\r?\n/);
  const commands: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? "";
    const match = rawLine.match(/^(\s*)(?:-\s*)?run:\s*(.*)$/);
    if (!match) continue;
    const baseIndent = (match[1] ?? "").length;
    const rest = stripComment(match[2] ?? "");
    if (
      rest === "|" ||
      rest === "|-" ||
      rest === "|+" ||
      rest === ">" ||
      rest === ">-" ||
      rest === ">+"
    ) {
      const blockLines: string[] = [];
      for (let j = i + 1; j < lines.length; j += 1) {
        const nextLine = lines[j] ?? "";
        if (nextLine.trim() === "") continue;
        const nextIndent = nextLine.match(/^(\s*)/)?.[1]?.length ?? 0;
        if (nextIndent <= baseIndent) {
          break;
        }
        blockLines.push(stripComment(nextLine));
        i = j;
      }
      commands.push(...blockLines);
    } else if (rest.length > 0) {
      commands.push(rest);
    }
  }
  return commands;
}

function splitChainedCommands(command: string): string[] {
  const unquoted = command.replace(/^["']|["']$/g, "").trim();
  return unquoted
    .split(/\s*(?:&&|\|\||;|\|)\s*/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function isAllowedPlaywrightCommand(segment: string): boolean {
  const lower = segment.toLowerCase();
  if (/^bun\s+run\s+test:e2e(?:\s|$)/.test(lower)) {
    return true;
  }
  return /^(?:\S*\/)?(?:node\s+\.\/node_modules\/@playwright\/test\/cli\.js|npx\s+(?:--yes\s+)?playwright)(?:\s|$)/.test(
    lower,
  );
}

function extractSubshellExpressions(command: string): string[] {
  const exprs: string[] = [];
  for (const match of command.matchAll(/\$\(([^)]+)\)|`([^`]+)`/g)) {
    const inner = match[1] ?? match[2];
    if (inner) {
      exprs.push(inner.trim());
    }
  }
  return exprs;
}

function checkNodeUsageInWorkflow(content: string, label: string): string[] {
  const errors: string[] = [];
  const jobsSection = extractTopLevelSection(content, "jobs");
  const nodeExecPattern =
    /(?:^|[\s/])(node|npm|npx|yarn|pnpm|corepack)(?:\s|$)/;

  for (const jobName of findJobNames(jobsSection)) {
    const body = extractIndentedSubBlock(jobsSection, 2, jobName);
    if (!body) continue;

    let jobUsesSetupNode = false;
    let jobRunsPlaywright = false;

    for (const rawLine of body.split(/\r?\n/)) {
      if (stripComment(rawLine).includes("actions/setup-node")) {
        jobUsesSetupNode = true;
      }
    }

    for (const command of extractRunCommandsFromJob(body)) {
      for (const sub of extractSubshellExpressions(command)) {
        if (nodeExecPattern.test(sub)) {
          errors.push(
            `[R0012-4] ${label} job "${jobName}" invokes Node tooling inside command substitution: ${sub}`,
          );
        }
      }
      for (const segment of splitChainedCommands(command)) {
        if (isAllowedPlaywrightCommand(segment)) {
          jobRunsPlaywright = true;
          continue;
        }
        if (nodeExecPattern.test(segment)) {
          errors.push(
            `[R0012-4] ${label} job "${jobName}" invokes Node tooling outside Playwright: ${segment}`,
          );
        }
      }
    }

    if (jobUsesSetupNode && !jobRunsPlaywright) {
      errors.push(
        `[R0012-4] ${label} job "${jobName}" uses actions/setup-node without running Playwright E2E`,
      );
    }
  }

  return errors;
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

  const aelJob = findJobBlockRunningAel(jobsSection);
  if (!aelJob) {
    errors.push(
      "[R0009-2] CI workflow must have a job that executes `ael check --strict`",
    );
  } else {
    if (/continue-on-error:\s*true\b/.test(aelJob.body)) {
      errors.push(
        "[R0009-2] The job running `ael check` must not set continue-on-error: true",
      );
    }
    const checkCmds = aelJob.commands.filter((cmd) =>
      /\bael\s+check\b/.test(cmd),
    );
    if (checkCmds.some((cmd) => !/--strict\b/.test(cmd))) {
      errors.push("[R0009-2] CI `ael check` command must pass `--strict`");
    }
    const swallowPattern =
      /\b(ael\s+(?:check|diff)|check:static|test:e2e)\b[^\n]*(?:\|\|\s*(?:true|:|exit\s+0)|;\s*true)\b/;
    if (aelJob.commands.some((cmd) => swallowPattern.test(cmd))) {
      errors.push(
        "[R0009-2] CI AEL/check/E2E steps must not swallow failures with `|| true`, `|| :`, `|| exit 0`, or `; true`",
      );
    }
    if (aelJob.commands.some((cmd) => /^\s*set\s+\+e\b/.test(cmd))) {
      errors.push(
        "[R0009-2] CI AEL job must not disable fail-fast with `set +e`",
      );
    }
    const allSegments = aelJob.commands.flatMap((cmd) =>
      splitChainedCommands(cmd),
    );
    if (
      !allSegments.some((seg) => /^bun\s+run\s+check:static(?:\s|$)/.test(seg))
    ) {
      errors.push("[R0009-2] CI workflow must execute `bun run check:static`");
    }
    if (!allSegments.some((seg) => /^bun\s+run\s+test:e2e(?:\s|$)/.test(seg))) {
      errors.push("[R0009-2] CI workflow must execute `bun run test:e2e`");
    }
  }

  const workflowsDir = dirname(workflowPath);
  const workflowFiles = readdirSync(workflowsDir)
    .filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))
    .sort();
  for (const file of workflowFiles) {
    const fileContent = readFileSync(join(workflowsDir, file), "utf8");
    errors.push(...checkNodeUsageInWorkflow(fileContent, file));
  }

  return {
    errors,
    warnings: [],
    summary: `CI workflow check: verified ${workflowPath} (R0009-2, R0012-4)`,
  };
}

if (import.meta.main) {
  const rootDir = resolve(import.meta.dir, "..", "..");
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
