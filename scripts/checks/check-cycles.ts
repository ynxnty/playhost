import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

export interface CheckResult {
  errors: string[];
  warnings: string[];
  summary: string;
}

const VALUE_IMPORT_PATTERN =
  /(?:^|\n)\s*(?:import|export)\s+(?!type\b)[\s\S]*?\bfrom\s+["'](\.[^"']+)["']/g;
const SIDE_EFFECT_IMPORT_PATTERN = /(?:^|\n)\s*import\s+["'](\.[^"']+)["']/g;

function walkTsFiles(dir: string, out: string[]): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkTsFiles(full, out);
      continue;
    }
    if (
      entry.isFile() &&
      entry.name.endsWith(".ts") &&
      !entry.name.endsWith(".test.ts")
    ) {
      out.push(full);
    }
  }
}

function resolveRelativeTarget(
  fromFile: string,
  specifier: string,
): string | null {
  const base = resolve(dirname(fromFile), specifier);
  const candidates = [base, `${base}.ts`, join(base, "index.ts")];
  for (const candidate of candidates) {
    if (existsSync(candidate) && candidate.endsWith(".ts")) {
      return candidate;
    }
  }
  return null;
}

function extractRelativeImports(filePath: string): string[] {
  const content = readFileSync(filePath, "utf8");
  const targets = new Set<string>();
  for (const pattern of [VALUE_IMPORT_PATTERN, SIDE_EFFECT_IMPORT_PATTERN]) {
    pattern.lastIndex = 0;
    for (const match of content.matchAll(pattern)) {
      const spec = match[1];
      if (!spec) continue;
      const target = resolveRelativeTarget(filePath, spec);
      if (target) {
        targets.add(target);
      }
    }
  }
  return Array.from(targets).sort();
}

export function checkHostCycles(options: { hostSrcDir: string }): CheckResult {
  const { hostSrcDir } = options;
  const files: string[] = [];
  walkTsFiles(hostSrcDir, files);
  files.sort();

  const graph = new Map<string, string[]>();
  for (const file of files) {
    graph.set(file, extractRelativeImports(file));
  }

  const state = new Map<string, "visiting" | "done">();
  const stack: string[] = [];
  const reported = new Set<string>();
  const errors: string[] = [];

  const dfs = (node: string): void => {
    state.set(node, "visiting");
    stack.push(node);

    for (const next of graph.get(node) ?? []) {
      if (!graph.has(next)) continue;
      const nextState = state.get(next);
      if (nextState === "visiting") {
        const startIdx = stack.indexOf(next);
        const cycleNodes = [...stack.slice(startIdx), next].map((p) =>
          relative(hostSrcDir, p).replace(/\\/g, "/"),
        );
        const key = cycleNodes.join(" -> ");
        if (!reported.has(key)) {
          reported.add(key);
          errors.push(`[R0014-4] Circular dependency detected: ${key}`);
        }
        continue;
      }
      if (!nextState) {
        dfs(next);
      }
    }

    stack.pop();
    state.set(node, "done");
  };

  for (const file of files) {
    if (!state.has(file)) {
      dfs(file);
    }
  }

  return {
    errors,
    warnings: [],
    summary: `Cycle check: verified ${files.length} files in ${hostSrcDir} (R0014-4)`,
  };
}

if (import.meta.main) {
  const rootDir = resolve(import.meta.dir, "..", "..");
  const result = checkHostCycles({
    hostSrcDir: join(rootDir, "packages", "host", "src"),
  });
  if (result.errors.length > 0) {
    for (const error of result.errors) {
      console.error(error);
    }
    process.exit(1);
  }
  console.log(result.summary);
}
