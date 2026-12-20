import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const EXPECTED_PACKAGES = ["compat", "contract", "host", "web"] as const;
type PackageName = (typeof EXPECTED_PACKAGES)[number];

const ALLOWED_WORKSPACE_DEPS: Record<
  PackageName,
  Partial<Record<(typeof DEP_FIELDS)[number], readonly string[]>>
> = {
  contract: {},
  host: {
    dependencies: ["@playhost/contract"],
    devDependencies: ["@playhost/contract"],
  },
  compat: {
    dependencies: ["@playhost/contract"],
    devDependencies: ["@playhost/contract"],
  },
  web: {
    dependencies: ["@playhost/contract"],
    devDependencies: ["@playhost/contract", "@playhost/host"],
  },
};

function resolveTargetPackage(
  depName: string,
  specifier: unknown,
): PackageName | null {
  if (depName.startsWith("@playhost/")) {
    const short = depName.slice("@playhost/".length);
    if ((EXPECTED_PACKAGES as readonly string[]).includes(short)) {
      return short as PackageName;
    }
  }
  if (typeof specifier === "string") {
    const match = specifier.match(
      /^(?:npm:@playhost\/|(?:file|link):(?:\.\.\/)+|(?:file|link):.*\/packages\/)([a-z0-9_-]+)/,
    );
    if (
      match?.[1] &&
      (EXPECTED_PACKAGES as readonly string[]).includes(match[1])
    ) {
      return match[1] as PackageName;
    }
  }
  return null;
}

const DEP_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

const FORBIDDEN_HOST_EXPOSURE_PACKAGES = [
  "nat-upnp",
  "upnp-client",
  "nat-pmp",
  "ngrok",
  "@ngrok/",
  "localtunnel",
  "cloudflared",
  "bore",
] as const;

const FORBIDDEN_HOST_ARCHIVE_PACKAGES = [
  "adm-zip",
  "yauzl",
  "unzipper",
  "jszip",
  "fflate",
  "extract-zip",
  "node-7z",
  "7zip-min",
  "tar",
  "tar-fs",
  "decompress",
  "unrar",
  "node-unrar-js",
] as const;

function matchesForbiddenPackage(
  depName: string,
  blocklist: readonly string[],
): boolean {
  return blocklist.some((forbidden) =>
    forbidden.endsWith("/")
      ? depName.startsWith(forbidden)
      : depName === forbidden,
  );
}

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
    const allowedByField = ALLOWED_WORKSPACE_DEPS[pkg];
    const ruleId = pkg === "contract" ? "R0014-3" : "R0014-2";

    for (const field of DEP_FIELDS) {
      const deps = manifest[field];
      if (!deps || typeof deps !== "object") {
        continue;
      }
      const allowed = new Set(allowedByField[field] ?? []);
      for (const [depName, specifier] of Object.entries(
        deps as Record<string, unknown>,
      )) {
        if (
          pkg === "host" &&
          matchesForbiddenPackage(depName, FORBIDDEN_HOST_EXPOSURE_PACKAGES)
        ) {
          errors.push(
            `[R0005-2] packages/host/package.json (${field}) must not depend on external exposure package ${depName}`,
          );
          continue;
        }
        if (
          pkg === "host" &&
          matchesForbiddenPackage(depName, FORBIDDEN_HOST_ARCHIVE_PACKAGES)
        ) {
          errors.push(
            `[R0004-3] packages/host/package.json (${field}) must not depend on archive extraction package ${depName}`,
          );
          continue;
        }
        const target = resolveTargetPackage(depName, specifier);
        const isPlayhostPkg = depName.startsWith("@playhost/");
        if (!target && !isPlayhostPkg) {
          continue;
        }
        const canonicalName = target ? `@playhost/${target}` : depName;
        if (!allowed.has(canonicalName)) {
          errors.push(
            `[${ruleId}] packages/${pkg}/package.json (${field}) must not depend on ${depName} (${String(specifier)})`,
          );
        }
      }
    }
  }

  return {
    errors,
    warnings: [],
    summary: `Packages check: ${EXPECTED_PACKAGES.length} packages verified (R0004-3, R0005-2, R0014-1, R0014-2, R0014-3)`,
  };
}

if (import.meta.main) {
  const rootDir = resolve(import.meta.dir, "..", "..");
  const result = checkPackages({ rootDir });

  if (result.errors.length > 0) {
    for (const error of result.errors) {
      console.error(error);
    }
    process.exit(1);
  }
  console.log(result.summary);
}
