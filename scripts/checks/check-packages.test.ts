import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkPackages } from "./check-packages";

const tempDirs: string[] = [];

function createWorkspace(
  packages: Record<string, Record<string, unknown>>,
): string {
  const rootDir = mkdtempSync(join(tmpdir(), "playhost-ael-packages-"));
  tempDirs.push(rootDir);
  const packagesDir = join(rootDir, "packages");
  mkdirSync(packagesDir, { recursive: true });
  for (const [name, manifest] of Object.entries(packages)) {
    const pkgDir = join(packagesDir, name);
    mkdirSync(pkgDir, { recursive: true });
    writeFileSync(
      join(pkgDir, "package.json"),
      JSON.stringify(manifest, null, 2),
      "utf8",
    );
    if (name === "web") {
      writeFileSync(
        join(pkgDir, "components.json"),
        JSON.stringify({ aliases: { ui: "@/shared/ui" } }, null, 2),
        "utf8",
      );
    }
  }
  return rootDir;
}

function validWorkspace(
  overrides: Partial<Record<string, Record<string, unknown>>> = {},
): Record<string, Record<string, unknown>> {
  return {
    contract: { name: "@playhost/contract" },
    host: {
      name: "@playhost/host",
      dependencies: { "@playhost/contract": "workspace:*" },
    },
    web: {
      name: "@playhost/web",
      dependencies: { "@playhost/contract": "workspace:*" },
    },
    compat: {
      name: "@playhost/compat",
      dependencies: { "@playhost/contract": "workspace:*" },
    },
    ...overrides,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("checkPackages", () => {
  test("passes for the 4 canonical packages with allowed manifest dependencies", () => {
    const rootDir = createWorkspace(validWorkspace());
    const result = checkPackages({ rootDir });
    expect(result.errors).toEqual([]);
  });

  test("fails when packages/ has an extra or missing directory (R0014-1)", () => {
    const extraRoot = createWorkspace({
      ...validWorkspace(),
      extra: { name: "@playhost/extra" },
    });
    const extraResult = checkPackages({ rootDir: extraRoot });
    expect(extraResult.errors.some((e) => e.includes("R0014-1"))).toBe(true);
    expect(extraResult.errors.some((e) => e.includes("extra"))).toBe(true);

    const missingPackages = validWorkspace();
    delete missingPackages.compat;
    const missingRoot = createWorkspace(missingPackages);
    const missingResult = checkPackages({ rootDir: missingRoot });
    expect(missingResult.errors.some((e) => e.includes("R0014-1"))).toBe(true);
    expect(missingResult.errors.some((e) => e.includes("compat"))).toBe(true);
  });

  test("fails when contract declares any @playhost/* dependency (R0014-3)", () => {
    const rootDir = createWorkspace(
      validWorkspace({
        contract: {
          name: "@playhost/contract",
          devDependencies: { "@playhost/host": "workspace:*" },
        },
      }),
    );
    const result = checkPackages({ rootDir });
    expect(result.errors.length).toBe(1);
    expect(result.errors[0]).toContain("R0014-3");
    expect(result.errors[0]).toContain("@playhost/host");
  });

  test("fails when host, compat, or web declares a forbidden @playhost/* dependency (R0014-2)", () => {
    const rootDir = createWorkspace(
      validWorkspace({
        host: {
          name: "@playhost/host",
          dependencies: { "@playhost/compat": "workspace:*" },
        },
        compat: {
          name: "@playhost/compat",
          dependencies: { "@playhost/host": "workspace:*" },
        },
        web: {
          name: "@playhost/web",
          dependencies: { "@playhost/compat": "workspace:*" },
        },
      }),
    );
    const result = checkPackages({ rootDir });
    expect(result.errors.length).toBe(3);
    expect(result.errors.every((e) => e.includes("R0014-2"))).toBe(true);
  });

  test("allows web to depend on @playhost/host as devDependency for Hono RPC types (R0014-2)", () => {
    const rootDir = createWorkspace(
      validWorkspace({
        web: {
          name: "@playhost/web",
          dependencies: { "@playhost/contract": "workspace:*" },
          devDependencies: { "@playhost/host": "workspace:*" },
        },
      }),
    );
    const result = checkPackages({ rootDir });
    expect(result.errors).toEqual([]);
  });

  test("rejects @playhost/host in web runtime dependencies and aliased file: links (R0014-2, R0014-3)", () => {
    const rootDir = createWorkspace(
      validWorkspace({
        web: {
          name: "@playhost/web",
          dependencies: {
            "@playhost/contract": "workspace:*",
            "@playhost/host": "workspace:*",
          },
        },
        contract: {
          name: "@playhost/contract",
          dependencies: { "my-alias": "file:../host" },
        },
      }),
    );
    const result = checkPackages({ rootDir });
    expect(result.errors.some((e) => e.includes("R0014-2"))).toBe(true);
    expect(result.errors.some((e) => e.includes("R0014-3"))).toBe(true);
  });

  test("rejects UPnP or tunnel packages in host manifest (R0005-2)", () => {
    const rootDir = createWorkspace(
      validWorkspace({
        host: {
          name: "@playhost/host",
          dependencies: {
            "@playhost/contract": "workspace:*",
            "nat-upnp": "^2.0.0",
            "@ngrok/ngrok": "^1.0.0",
          },
        },
      }),
    );
    const result = checkPackages({ rootDir });
    expect(result.errors.filter((e) => e.includes("R0005-2")).length).toBe(2);
  });

  test("rejects archive extraction packages in host manifest (R0004-3)", () => {
    const rootDir = createWorkspace(
      validWorkspace({
        host: {
          name: "@playhost/host",
          dependencies: {
            "@playhost/contract": "workspace:*",
            "adm-zip": "^0.5.0",
            yauzl: "^3.0.0",
          },
        },
      }),
    );
    const result = checkPackages({ rootDir });
    expect(result.errors.filter((e) => e.includes("R0004-3")).length).toBe(2);
  });

  test("enforces R0013-3 shadcn/ui location, R0013-4 compat isolation, R0013-6 code router, and R0013-7 no SW", () => {
    const compatUiRoot = createWorkspace(
      validWorkspace({
        compat: {
          name: "@playhost/compat",
          dependencies: {
            "@playhost/contract": "workspace:*",
            react: "^19.0.0",
          },
        },
      }),
    );
    expect(
      checkPackages({ rootDir: compatUiRoot }).errors.some((e) =>
        e.includes("R0013-4"),
      ),
    ).toBe(true);

    const webRouterSwRoot = createWorkspace(
      validWorkspace({
        web: {
          name: "@playhost/web",
          dependencies: { "@playhost/contract": "workspace:*" },
          devDependencies: {
            "@tanstack/router-plugin": "^1.0.0",
            "vite-plugin-pwa": "^1.0.0",
          },
        },
      }),
    );
    writeFileSync(
      join(webRouterSwRoot, "packages", "web", "components.json"),
      JSON.stringify({ aliases: { ui: "@/components/ui" } }),
      "utf8",
    );
    mkdirSync(join(webRouterSwRoot, "packages", "web", "src", "components"), {
      recursive: true,
    });
    writeFileSync(
      join(webRouterSwRoot, "packages", "web", "src", "routeTree.gen.ts"),
      "// generated",
      "utf8",
    );
    writeFileSync(
      join(webRouterSwRoot, "packages", "web", "index.html"),
      '<script>navigator.serviceWorker.register("/sw.js")</script><iframe src="/games/1/"></iframe>',
      "utf8",
    );
    mkdirSync(join(webRouterSwRoot, "packages", "web", "public"), {
      recursive: true,
    });
    writeFileSync(
      join(webRouterSwRoot, "packages", "web", "public", "sw.js"),
      "// sw",
      "utf8",
    );
    const errors = checkPackages({ rootDir: webRouterSwRoot }).errors;
    expect(errors.some((e) => e.includes("R0013-3"))).toBe(true);
    expect(errors.some((e) => e.includes("src/components"))).toBe(true);
    expect(errors.some((e) => e.includes("R0013-6"))).toBe(true);
    expect(errors.some((e) => e.includes("routeTree.gen.ts"))).toBe(true);
    expect(errors.some((e) => e.includes("R0013-7"))).toBe(true);
    expect(errors.some((e) => e.includes("index.html"))).toBe(true);
    expect(errors.some((e) => e.includes("sw.js"))).toBe(true);
    expect(errors.some((e) => e.includes("R0013-8"))).toBe(true);
  });
});
