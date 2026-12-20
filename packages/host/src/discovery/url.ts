export interface DiscoveryUrlsInput {
  localHostName: string;
  port: number;
  lanIpv4Addresses: readonly string[];
}

export interface DiscoveryUrls {
  bonjourHost: string;
  bonjourUrl: string;
  ipUrls: string[];
  port: number;
}

function isValidIpv4(address: string): boolean {
  const match = address.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) {
    return false;
  }
  return match.slice(1).every((part) => {
    const value = Number.parseInt(part, 10);
    return value >= 0 && value <= 255 && String(value) === part;
  });
}

function isExcludedIpv4(address: string): boolean {
  return (
    address.startsWith("127.") ||
    address.startsWith("169.254.") ||
    address === "0.0.0.0"
  );
}

function assertBareRootUrl(url: URL): string {
  if (
    url.search !== "" ||
    url.hash !== "" ||
    url.username !== "" ||
    url.password !== "" ||
    url.pathname !== "/"
  ) {
    throw new Error(
      `Discovery URL must not include credentials, query, hash, or subpath: ${url.toString()}`,
    );
  }
  return url.toString();
}

function buildOriginRootUrl(host: string, port: number): string {
  const url = new URL(port === 80 ? `http://${host}/` : `http://${host}:${port}/`);
  return assertBareRootUrl(url);
}

export function normalizeBonjourHost(rawHostName: string): string {
  const withoutTrailingDots = rawHostName.trim().replace(/\.+$/, "");
  const withoutLocalSuffix = withoutTrailingDots.replace(/\.local$/i, "");
  const firstLabel = withoutLocalSuffix.split(".")[0] ?? "";
  const sanitized = firstLabel
    .replace(/[\s_]+/g, "-")
    .replace(/[^A-Za-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/g, "");
  const label = sanitized.length > 0 ? sanitized : "playhost";
  return `${label}.local`;
}

/**
 * Single authoritative builder for discovery/QR URLs (R0011-1).
 * Intentionally accepts only hostname, port, and LAN IPv4 addresses so PINs
 * and cookie values can never be embedded into the generated URLs.
 */
export function buildHostDiscoveryUrls(
  input: DiscoveryUrlsInput,
): DiscoveryUrls {
  if (
    !Number.isInteger(input.port) ||
    input.port < 1 ||
    input.port > 65535
  ) {
    throw new RangeError(`Invalid discovery port: ${input.port}`);
  }

  const bonjourHost = normalizeBonjourHost(input.localHostName);
  const bonjourUrl = buildOriginRootUrl(bonjourHost, input.port);

  const seenIps = new Set<string>();
  const ipUrls: string[] = [];
  for (const rawIp of input.lanIpv4Addresses) {
    const ip = rawIp.trim();
    if (!isValidIpv4(ip) || isExcludedIpv4(ip) || seenIps.has(ip)) {
      continue;
    }
    seenIps.add(ip);
    ipUrls.push(buildOriginRootUrl(ip, input.port));
  }

  return {
    bonjourHost,
    bonjourUrl,
    ipUrls,
    port: input.port,
  };
}
