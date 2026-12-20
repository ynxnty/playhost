function toPosixSlashes(input: string): string {
  return input.replace(/\\/g, "/");
}

function normalizeSegments(segments: string[], absolute: boolean): string[] {
  const stack: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === ".") {
      continue;
    }
    if (segment === "..") {
      if (stack.length > 0 && stack[stack.length - 1] !== "..") {
        stack.pop();
      } else if (!absolute) {
        stack.push("..");
      }
      continue;
    }
    stack.push(segment);
  }
  return stack;
}

function normalize(input: string): string {
  if (!input) {
    return ".";
  }
  const slashed = toPosixSlashes(input);
  const absolute = slashed.startsWith("/");
  const trailingSlash = slashed.endsWith("/") && slashed.length > 1;
  const resolved = normalizeSegments(slashed.split("/"), absolute).join("/");
  if (absolute) {
    return resolved ? `/${resolved}${trailingSlash ? "/" : ""}` : "/";
  }
  if (!resolved) {
    return trailingSlash ? "./" : ".";
  }
  return `${resolved}${trailingSlash ? "/" : ""}`;
}

function isAbsolute(input: string): boolean {
  return toPosixSlashes(input).startsWith("/");
}

function join(...paths: string[]): string {
  const nonEmpty = paths.filter((part) => part.length > 0);
  if (nonEmpty.length === 0) {
    return ".";
  }
  return normalize(nonEmpty.join("/"));
}

function resolve(...paths: string[]): string {
  let resolvedPath = "";
  let resolvedAbsolute = false;

  for (let i = paths.length - 1; i >= 0 && !resolvedAbsolute; i -= 1) {
    const raw = paths[i];
    if (!raw) {
      continue;
    }
    const part = toPosixSlashes(raw);
    resolvedPath = resolvedPath ? `${part}/${resolvedPath}` : part;
    resolvedAbsolute = part.startsWith("/");
  }

  if (!resolvedAbsolute) {
    resolvedPath = resolvedPath ? `/game/${resolvedPath}` : "/game";
    resolvedAbsolute = true;
  }

  const normalized = normalizeSegments(
    resolvedPath.split("/"),
    resolvedAbsolute,
  ).join("/");
  return `/${normalized}`;
}

function dirname(input: string): string {
  if (!input) {
    return ".";
  }
  const slashed = toPosixSlashes(input);
  const hasRoot = slashed.startsWith("/");
  const trimmed = slashed.replace(/\/+$/, "");
  if (!trimmed) {
    return hasRoot ? "/" : ".";
  }
  const idx = trimmed.lastIndexOf("/");
  if (idx === -1) {
    return ".";
  }
  if (idx === 0) {
    return "/";
  }
  return trimmed.slice(0, idx);
}

function basename(input: string, suffix?: string): string {
  if (!input) {
    return "";
  }
  const trimmed = toPosixSlashes(input).replace(/\/+$/, "");
  if (!trimmed) {
    return "";
  }
  const idx = trimmed.lastIndexOf("/");
  const base = idx === -1 ? trimmed : trimmed.slice(idx + 1);
  if (suffix && base.endsWith(suffix) && base.length >= suffix.length) {
    return base.slice(0, base.length - suffix.length);
  }
  return base;
}

function extname(input: string): string {
  const base = basename(input);
  const idx = base.lastIndexOf(".");
  if (idx <= 0) {
    return "";
  }
  return base.slice(idx);
}

function relative(from: string, to: string): string {
  const fromAbs = resolve(from);
  const toAbs = resolve(to);
  if (fromAbs === toAbs) {
    return "";
  }
  const fromParts = fromAbs.split("/").filter(Boolean);
  const toParts = toAbs.split("/").filter(Boolean);
  let common = 0;
  while (
    common < fromParts.length &&
    common < toParts.length &&
    fromParts[common] === toParts[common]
  ) {
    common += 1;
  }
  const up = fromParts.slice(common).map(() => "..");
  const down = toParts.slice(common);
  return [...up, ...down].join("/");
}

export const posixPath = {
  sep: "/" as const,
  delimiter: ":" as const,
  normalize,
  join,
  resolve,
  dirname,
  basename,
  extname,
  isAbsolute,
  relative,
};
