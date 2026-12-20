import { join, resolve } from "node:path";
import { runCli } from "../packages/host/src";

const repoRoot = resolve(import.meta.dir, "..");
const compatBundlePath = join(
  repoRoot,
  "packages",
  "compat",
  "dist",
  "compat.iife.js",
);
const webDistDir = join(repoRoot, "packages", "web", "dist");

const exitCode = await runCli(process.argv.slice(2), {
  compatBundlePath,
  webDistDir,
});
process.exitCode = exitCode;
