import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

function parseOutfile(argv: readonly string[]): string {
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i] ?? "";
    if (token === "--outfile") {
      const next = argv[i + 1];
      if (!next || next.length === 0) {
        throw new Error("--outfile requires a path");
      }
      return resolve(next);
    }
    if (token.startsWith("--outfile=")) {
      const value = token.slice("--outfile=".length);
      if (value.length === 0) {
        throw new Error("--outfile requires a path");
      }
      return resolve(value);
    }
  }
  return resolve(import.meta.dir, "..", "dist", "playhost");
}

function collectFiles(
  rootDir: string,
  currentDir: string,
  out: string[],
): void {
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(rootDir, fullPath, out);
      continue;
    }
    if (entry.isFile()) {
      const relPath = relative(rootDir, fullPath).replace(/\\/g, "/");
      out.push(relPath);
    }
  }
}

function buildCompileEntrySource(options: {
  compatBase64: string;
  webEntries: ReadonlyArray<readonly [string, string]>;
}): string {
  const entriesLiteral = options.webEntries
    .map(
      ([relPath, b64]) =>
        `  [${JSON.stringify(relPath)}, decodeBase64(${JSON.stringify(b64)})],`,
    )
    .join("\n");

  return `import { runCli } from "../src";

function decodeBase64(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, "base64"));
}

const embeddedAssets = {
  compatBundle: decodeBase64(${JSON.stringify(options.compatBase64)}),
  webAssets: new Map<string, Uint8Array>([
${entriesLiteral}
  ]),
};

const exitCode = await runCli(process.argv.slice(2), { embeddedAssets });
process.exitCode = exitCode;
`;
}

const repoRoot = resolve(import.meta.dir, "..");
const outfile = parseOutfile(process.argv.slice(2));
const compatBundlePath = join(
  repoRoot,
  "packages",
  "compat",
  "dist",
  "compat.iife.js",
);
const webDistDir = join(repoRoot, "packages", "web", "dist");
const webIndexPath = join(webDistDir, "index.html");

if (!existsSync(compatBundlePath)) {
  throw new Error(
    `Missing compat bundle at ${compatBundlePath}. Run "bun run build:compat" first.`,
  );
}
if (!existsSync(webIndexPath)) {
  throw new Error(
    `Missing web build at ${webIndexPath}. Run "bun run build:web" first.`,
  );
}

const webFiles: string[] = [];
collectFiles(webDistDir, webDistDir, webFiles);
webFiles.sort();

const compatBase64 = readFileSync(compatBundlePath).toString("base64");
const webEntries = webFiles.map(
  (relPath) =>
    [
      relPath,
      readFileSync(join(webDistDir, relPath)).toString("base64"),
    ] as const,
);

const hostDistDir = join(repoRoot, "packages", "host", "dist");
const entryPath = join(hostDistDir, ".compile-entry.ts");
mkdirSync(hostDistDir, { recursive: true });
mkdirSync(dirname(outfile), { recursive: true });

try {
  writeFileSync(
    entryPath,
    buildCompileEntrySource({ compatBase64, webEntries }),
    "utf8",
  );
  const proc = Bun.spawnSync(
    [process.execPath, "build", "--compile", entryPath, "--outfile", outfile],
    {
      cwd: repoRoot,
      stdout: "inherit",
      stderr: "inherit",
    },
  );
  if (proc.exitCode !== 0) {
    throw new Error(
      `bun build --compile failed with exit code ${proc.exitCode}`,
    );
  }
  console.log(
    `Built standalone binary: ${outfile} (embedded compat + ${webEntries.length} web assets)`,
  );
} finally {
  rmSync(entryPath, { force: true });
}
