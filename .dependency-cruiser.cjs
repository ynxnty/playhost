/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "R0014-3-contract-no-deps",
      severity: "error",
      comment: "R0014-3: contract must not depend on any other package",
      from: {
        path: "^packages/contract/",
      },
      to: {
        path: "^packages/(?!contract/)",
      },
    },
    {
      name: "R0014-2-host-allowed-packages",
      severity: "error",
      comment: "R0014-2: host may only depend on contract",
      from: {
        path: "^packages/host/",
      },
      to: {
        path: "^packages/(web|compat)/",
      },
    },
    {
      name: "R0014-2-compat-allowed-packages",
      severity: "error",
      comment: "R0014-2: compat may only depend on contract",
      from: {
        path: "^packages/compat/",
      },
      to: {
        path: "^packages/(host|web)/",
      },
    },
    {
      name: "R0014-2-web-no-compat",
      severity: "error",
      comment: "R0014-2: web must not depend on compat",
      from: {
        path: "^packages/web/",
      },
      to: {
        path: "^packages/compat/",
      },
    },
    {
      name: "R0014-2-web-to-host-type-only",
      severity: "error",
      comment: "R0014-2: web may only import host using import type",
      from: {
        path: "^packages/web/",
      },
      to: {
        path: "^packages/host/",
        dependencyTypesNot: ["type-only"],
      },
    },
    {
      name: "R0014-4-host-no-cycles",
      severity: "error",
      comment: "R0014-4: host/src must have no circular dependencies",
      from: {
        path: "^packages/host/src/",
      },
      to: {
        circular: true,
      },
    },
    {
      name: "R0014-4-host-runtime-no-upward",
      severity: "error",
      comment: "R0014-4: runtime must not depend on http or domain modules",
      from: {
        path: "^packages/host/src/runtime/",
      },
      to: {
        path: "^packages/host/src/(http|library|saves|access|delivery|discovery)/",
      },
    },
    {
      name: "R0014-4-host-domain-no-http",
      severity: "error",
      comment: "R0014-4: domain modules must not depend on http",
      from: {
        path: "^packages/host/src/(library|saves|access|delivery|discovery)/",
      },
      to: {
        path: "^packages/host/src/http/",
      },
    },
    {
      name: "R0014-5-host-module-public-api",
      severity: "error",
      comment:
        "R0014-5: cross-module imports in host/src must go through index.ts",
      from: {
        path: "^packages/host/src/([^/]+)/",
      },
      to: {
        path: "^packages/host/src/(library|saves|access|delivery|discovery|runtime)/(?!index\\.ts$)",
        pathNot: "^packages/host/src/$1/",
      },
    },
    {
      name: "R0014-5-host-root-public-api",
      severity: "error",
      comment:
        "R0014-5: root files in host/src must import module internals only through index.ts",
      from: {
        path: "^packages/host/src/[^/]+\\.ts$",
      },
      to: {
        path: "^packages/host/src/(library|saves|access|delivery|discovery|runtime)/(?!index\\.ts$)",
      },
    },
    {
      name: "R0014-6-host-fs-and-bun-in-runtime-only",
      severity: "error",
      comment:
        "R0014-6 / R0012-1: only runtime/ (and test files) may import fs or bun:* modules",
      from: {
        path: "^packages/host/src/(?!runtime/)",
        pathNot: "\\.test\\.ts$",
      },
      to: {
        path: "^(?:node:)?fs(?:/promises)?$|^bun:",
      },
    },
    {
      name: "R0012-2-compat-no-node-core",
      severity: "error",
      comment: "R0012-2: compat must not import Node core modules",
      from: {
        path: "^packages/compat/src/",
        pathNot: "\\.test\\.ts$",
      },
      to: {
        dependencyTypes: ["core"],
      },
    },
    {
      name: "R0012-2-compat-no-node-or-bun-protocol",
      severity: "error",
      comment: "R0012-2: compat must not import node:* or bun:* modules",
      from: {
        path: "^packages/compat/src/",
        pathNot: "\\.test\\.ts$",
      },
      to: {
        path: "^(?:node:|bun:)",
      },
    },
    {
      name: "R0012-3-host-no-compat-runtime-import",
      severity: "error",
      comment: "R0012-3: host must not import compat as code",
      from: {
        path: "^packages/host/src/",
      },
      to: {
        path: "^packages/compat/",
      },
    },
    {
      name: "R0015-1-compat-concerns-isolated",
      severity: "error",
      comment:
        "R0015-1: compat concern modules must not import each other; only bootstrap/ coordinates them",
      from: {
        path: "^packages/compat/src/(storage|nwjs|overlay)/",
      },
      to: {
        path: "^packages/compat/src/(storage|nwjs|overlay|bootstrap)/",
        pathNot: "^packages/compat/src/$1/",
      },
    },
    {
      name: "R0015-3-compat-no-mv-to-mz",
      severity: "error",
      comment: "R0015-3: mv.ts must not import mz.ts",
      from: {
        path: "^packages/compat/src/.*/mv\\.ts$",
      },
      to: {
        path: "^packages/compat/src/.*/mz\\.ts$",
      },
    },
    {
      name: "R0015-3-compat-no-mz-to-mv",
      severity: "error",
      comment: "R0015-3: mz.ts must not import mv.ts",
      from: {
        path: "^packages/compat/src/.*/mz\\.ts$",
      },
      to: {
        path: "^packages/compat/src/.*/mv\\.ts$",
      },
    },
  ],
  options: {
    doNotFollow: {
      path: "node_modules",
    },
    tsPreCompilationDeps: true,
    tsConfig: {
      fileName: "tsconfig.base.json",
    },
  },
};
