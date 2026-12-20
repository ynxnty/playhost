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
