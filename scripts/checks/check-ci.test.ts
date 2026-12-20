import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkCiWorkflow } from "./check-ci";

const tempDirs: string[] = [];

function createWorkflow(content: string): string {
  const dir = mkdtempSync(join(tmpdir(), "playhost-ael-ci-"));
  tempDirs.push(dir);
  const path = join(dir, "ci.yml");
  writeFileSync(path, content, "utf8");
  return path;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("checkCiWorkflow", () => {
  test("passes for a workflow triggered on pull_request and push to main running ael check --strict, check:static, and test:e2e", () => {
    const workflowPath = createWorkflow(`name: CI
on:
  pull_request:
  push:
    branches:
      - main

jobs:
  ael:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: ael check --no-daemon --strict
      - run: bun run check:static
      - run: bun run test:e2e
`);

    const result = checkCiWorkflow({ workflowPath });
    expect(result.errors).toEqual([]);
  });

  test("fails when workflow file is missing", () => {
    const result = checkCiWorkflow({
      workflowPath: "/tmp/non-existent-playhost-ci-workflow.yml",
    });
    expect(result.errors.length).toBe(1);
    expect(result.errors[0]).toContain("R0009-2");
  });

  test("fails when pull_request or push to main trigger is missing", () => {
    const workflowPath = createWorkflow(`name: CI
on:
  push:
    branches: [develop]

jobs:
  ael:
    runs-on: ubuntu-latest
    steps:
      - run: ael check --strict
      - run: bun run check:static
      - run: bun run test:e2e
`);

    const result = checkCiWorkflow({ workflowPath });
    expect(result.errors.some((e) => e.includes("pull_request"))).toBe(true);
    expect(result.errors.some((e) => e.includes("main"))).toBe(true);
  });

  test("fails when ael check, check:static, test:e2e, or --strict is missing or ignored", () => {
    const missingAel = createWorkflow(`name: CI
on:
  pull_request:
  push:
    branches: [main]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - run: bun run test
`);
    expect(
      checkCiWorkflow({ workflowPath: missingAel }).errors.some((e) =>
        e.includes("ael check"),
      ),
    ).toBe(true);

    const ignoredAel = createWorkflow(`name: CI
on:
  pull_request:
  push:
    branches: [main]
jobs:
  ael:
    runs-on: ubuntu-latest
    continue-on-error: true
    steps:
      - run: ael check
`);
    const ignoredResult = checkCiWorkflow({ workflowPath: ignoredAel });
    expect(
      ignoredResult.errors.some((e) => e.includes("continue-on-error")),
    ).toBe(true);
    expect(ignoredResult.errors.some((e) => e.includes("--strict"))).toBe(true);
    expect(ignoredResult.errors.some((e) => e.includes("check:static"))).toBe(
      true,
    );
    expect(ignoredResult.errors.some((e) => e.includes("test:e2e"))).toBe(true);
  });

  test("handles main-backup bypass, quoted main, and swallowed || true failures", () => {
    const backupBranch = createWorkflow(`name: CI
on:
  pull_request:
  push:
    branches: [main-backup]
jobs:
  ael:
    runs-on: ubuntu-latest
    steps:
      - run: ael check --strict
      - run: bun run check:static
      - run: bun run test:e2e
`);
    expect(
      checkCiWorkflow({ workflowPath: backupBranch }).errors.some((e) =>
        e.includes("main"),
      ),
    ).toBe(true);

    const quotedMain = createWorkflow(`name: CI
on:
  pull_request:
  push:
    branches:
      - "main"
jobs:
  ael:
    runs-on: ubuntu-latest
    steps:
      - run: ael check --strict || true
      - run: bun run check:static
      - run: bun run test:e2e
`);
    const quotedResult = checkCiWorkflow({ workflowPath: quotedMain });
    expect(quotedResult.errors.some((e) => e.includes("main"))).toBe(false);
    expect(quotedResult.errors.some((e) => e.includes("|| true"))).toBe(true);
  });

  test("allows Node only for Playwright E2E steps and rejects other Node usage (R0012-4)", () => {
    const validPlaywright = createWorkflow(`name: CI
on:
  pull_request:
  push:
    branches: [main]
jobs:
  ael:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/setup-node@v4
        with:
          node-version: 24
      - run: node ./node_modules/@playwright/test/cli.js install --with-deps chromium
      - run: ael check --no-daemon --strict
      - run: bun run check:static
      - run: bun run test:e2e
`);
    expect(checkCiWorkflow({ workflowPath: validPlaywright }).errors).toEqual(
      [],
    );

    const forbiddenNode = createWorkflow(`name: CI
on:
  pull_request:
  push:
    branches: [main]
jobs:
  ael:
    runs-on: ubuntu-latest
    steps:
      - run: ael check --strict
      - run: bun run check:static
      - run: bun run test:e2e
      - run: ael check --strict && node evil.js
      - run: "node quoted.js"
      - run: |
          /usr/bin/node multiline.js
          corepack enable
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/setup-node@v4
      - run: node script.js
      - run: npm test
      - run: npx tsc
`);
    const badResult = checkCiWorkflow({ workflowPath: forbiddenNode });
    expect(badResult.errors.some((e) => e.includes("node script.js"))).toBe(
      true,
    );
    expect(badResult.errors.some((e) => e.includes("npm test"))).toBe(true);
    expect(badResult.errors.some((e) => e.includes("npx tsc"))).toBe(true);
    expect(badResult.errors.some((e) => e.includes("setup-node"))).toBe(true);
    expect(badResult.errors.some((e) => e.includes("node evil.js"))).toBe(true);
    expect(badResult.errors.some((e) => e.includes("node quoted.js"))).toBe(
      true,
    );
    expect(
      badResult.errors.some((e) => e.includes("/usr/bin/node multiline.js")),
    ).toBe(true);
    expect(badResult.errors.some((e) => e.includes("corepack"))).toBe(true);

    const sneakyNode = createWorkflow(`name: CI
on:
  pull_request:
  push:
    branches: [main]
jobs:
  ael:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/setup-node@v4
      - run: ael check --strict $(node evil.js)
      - run: node evil.js --tag=playwright
      - run: echo "bun run check:static"
      - run: bun run test:e2e
`);
    const sneakyResult = checkCiWorkflow({ workflowPath: sneakyNode });
    expect(
      sneakyResult.errors.some((e) => e.includes("command substitution")),
    ).toBe(true);
    expect(
      sneakyResult.errors.some((e) => e.includes("--tag=playwright")),
    ).toBe(true);
    expect(
      sneakyResult.errors.some((e) => e.includes("bun run check:static")),
    ).toBe(true);

    const setupNodeNoE2e = createWorkflow(`name: CI
on:
  pull_request:
  push:
    branches: [main]
jobs:
  ael:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/setup-node@v4
      - run: ael check --strict
      - run: bun run check:static
`);
    const noE2eResult = checkCiWorkflow({ workflowPath: setupNodeNoE2e });
    expect(noE2eResult.errors.some((e) => e.includes("setup-node"))).toBe(true);
  });
});
