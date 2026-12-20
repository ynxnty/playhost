#!/usr/bin/env bash
set -euo pipefail

if ! command -v bun >/dev/null 2>&1 && [ -d "$HOME/.bun/bin" ]; then
  export PATH="$HOME/.bun/bin:$PATH"
fi

if ! command -v node >/dev/null 2>&1 && [ -d "$HOME/.local/bin" ]; then
  export PATH="$HOME/.local/bin:$PATH"
fi

echo "==> [R0009-1] Checking ADR rule coverage and superseded warnings"
bun ael/check-coverage.ts

echo "==> [R0009-2, R0012-4] Checking CI workflow enforcement"
bun ael/check-ci.ts

echo "==> [R0009-3, R0009-4] Checking test game fixtures and deterministic assets"
bun ael/check-fixtures.ts

echo "==> [R0004-3, R0005-2, R0014-1, R0014-2, R0014-3] Checking packages layout and manifests"
bun ael/check-packages.ts

echo "==> [R0012-2, R0012-3, R0014-2, R0014-3, R0014-4, R0014-5, R0014-6, R0015-1, R0015-3] Running dependency-cruiser"
bunx --bun depcruise packages --config .dependency-cruiser.cjs

echo "==> [R0001-3, R0002-2, R0003-2, R0003-3, R0003-4, R0004-1, R0004-3, R0005-2, R0005-3, R0006-1, R0008-2, R0010-1, R0010-2, R0012-1, R0012-2, R0014-2, R0014-6, R0015-2] Running ast-grep"
bunx --bun ast-grep scan

echo "==> [R0010-3] Running host settings overlap unit tests"
bun test packages/host/src/runtime/settings.test.ts

echo "==> [R0001-1, R0001-2, R0002-1, R0004-4, R0008-1, R0008-3] Running library and storage-path unit tests"
bun test packages/host/src/runtime/data-dir.test.ts packages/host/src/library/

echo "==> [build] Building compat IIFE bundle"
bun run build:compat

echo "==> [R0001-3, R0006-3, R0015-2] Running delivery and compat bootstrap unit tests"
bun test packages/host/src/delivery/ packages/compat/src/bootstrap/

echo "==> [R0003-2, R0003-3, R0003-4] Running saves and compat storage unit tests"
bun test packages/host/src/saves/ packages/compat/src/storage/

echo "==> [R0004-2, R0005-1, R0005-3, R0005-4] Running access and HTTP security unit tests"
bun test packages/host/src/access/ packages/host/src/http/app.test.ts

echo "==> [R0003-1, R0003-3, R0012-4] Running Playwright E2E tests (Node)"
node ./node_modules/@playwright/test/cli.js test

echo "AEL: ALL CHECKS PASSED"
