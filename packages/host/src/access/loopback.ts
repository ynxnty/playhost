function isIpv4Loopback(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) {
    return false;
  }
  const octets = parts.map((part) => {
    if (!/^\d{1,3}$/.test(part)) {
      return Number.NaN;
    }
    const value = Number(part);
    return value >= 0 && value <= 255 ? value : Number.NaN;
  });
  if (octets.some((o) => Number.isNaN(o))) {
    return false;
  }
  return octets[0] === 127;
}

function isIpv6Loopback(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === "::1") {
    return true;
  }
  if (lower.startsWith("::ffff:")) {
    return isIpv4Loopback(lower.slice("::ffff:".length));
  }
  const groups = lower.split(":");
  if (groups.length === 8) {
    return groups.every((group, idx) =>
      idx === 7 ? /^0{0,3}1$/.test(group) : /^0{1,4}$/.test(group),
    );
  }
  return false;
}

/**
 * Determines whether the socket peer IP is a loopback address.
 * Never reads or trusts HTTP headers (R0005-3).
 */
export function isLoopbackAddress(
  remoteAddress: string | null | undefined,
): boolean {
  if (!remoteAddress) {
    return false;
  }
  const trimmed = remoteAddress.trim();
  if (trimmed.length === 0) {
    return false;
  }
  const unwrapped =
    trimmed.startsWith("[") && trimmed.endsWith("]")
      ? trimmed.slice(1, -1)
      : trimmed;
  return isIpv4Loopback(unwrapped) || isIpv6Loopback(unwrapped);
}
