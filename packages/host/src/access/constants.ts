export const PIN_LENGTH = 6;
export const PIN_MAX_FAILED_ATTEMPTS = 5;
export const PIN_LOCKOUT_DURATION_MS = 15 * 60 * 1000;

export const DEVICE_COOKIE_NAME = "playhost_device";
export const DEVICE_COOKIE_TTL_SECONDS = 30 * 24 * 60 * 60;

export const PUBLIC_ALLOWLIST_EXACT_PATHS = new Set<string>([
  "/pin",
  "/api/access/status",
  "/api/access/verify",
  "/manifest.webmanifest",
  "/favicon.ico",
]);

export const PUBLIC_ALLOWLIST_PREFIXES = ["/assets/"] as const;

export function isPublicAllowlistedPath(pathname: string): boolean {
  if (
    !pathname.startsWith("/") ||
    pathname.includes("\\") ||
    /%2e/i.test(pathname) ||
    /%5c/i.test(pathname)
  ) {
    return false;
  }
  const segments = pathname.split("/");
  if (segments.includes("..")) {
    return false;
  }
  if (PUBLIC_ALLOWLIST_EXACT_PATHS.has(pathname)) {
    return true;
  }
  return PUBLIC_ALLOWLIST_PREFIXES.some((prefix) =>
    pathname.startsWith(prefix),
  );
}
