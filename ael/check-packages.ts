import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const EXPECTED_PACKAGES = ["compat", "contract", "host", "web"] as const;
type PackageName = (typeof EXPECTED_PACKAGES)[number];

const ALLOWED_WORKSPACE_DEPS: Record<PackageName, readonly string[]> = {
  contract: [],
  host: ["@playhost/contract"],
  compat: ["@playhost/contract"],
  web: ["@playhost/contract", "@playhost/host"],
};

const DEP_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

export interface CheckResult {
  errors: string[];
  warnings: string[];
  summary: string;
}

export function checkPackages(options: { rootDir: string }): CheckResult {
  const { rootDir } = options;
  const packagesDir = join(rootDir, "packages");
  const errors: string[] = [];

  if (!existsSync(packagesDir)) {
    return {
      errors: [`[R0014-1] packages/ directory not found at ${packagesDir}`],
      warnings: [],
      summary: "Packages check failed",
    };
  }

  const actualDirs = readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  const expectedSet = new Set<string>(EXPECTED_PACKAGES);
  const actualSet = new Set<string>(actualDirs);

  for (const dir of actualDirs) {
    if (!expectedSet.has(dir)) {
      errors.push(
        `[R0014-1] Unexpected package directory: packages/${dir} (only ${EXPECTED_PACKAGES.join(", ")} are allowed)`,
      );
    }
  }
  for (const expected of EXPECTED_PACKAGES) {
    if (!actualSet.has(expected)) {
      errors.push(
        `[R0014-1] Missing required package directory: packages/${expected}`,
      );
    }
  }

  for (const pkg of EXPECTED_PACKAGES) {
    const manifestPath = join(packagesDir, pkg, "package.json");
    if (!existsSync(manifestPath)) {
      errors.push(`[R0014-1] Missing manifest: packages/${pkg}/package.json`);
      continue;
    }

    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<
      string,
      unknown
    >;
    const allowed = new Set(ALLOWED_WORKSPACE_DEPS[pkg]);
    const ruleId = pkg === "contract" ? "R0014-3" : "R0014-2";

    for (const field of DEP_FIELDS) {
      const deps = manifest[field];
      if (!deps || typeof deps !== "object") {
        continue;
      }
      for (const depName of Object.keys(deps as Record<string, unknown>)) {
        if (!depName.startsWith("@playhost/")) {
          continue;
        }
        if (!allowed.has(depName)) {
          errors.push(
            `[${ruleId}] packages/${pkg}/package.json (${field}) must not depend on ${depName}`,
          );
        }
      }
    }
  }

  return {
    errors,
    warnings: [],
    summary: `Packages check: ${EXPECTED_PACKAGES.length} packages verified (R0014-1, R0014-2, R0014-3)`,
  };
}

if (import.meta.main) {
  const rootDir = resolve(import.meta.dir, "..");
  const result = checkPackages({ rootDir });

  if (result.errors.length > 0) {
    for (const error of result.errors) {
      console.error(error);
    }
    process.exit(1);
  }
  console.log(result.summary);
}
