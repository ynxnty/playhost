import { execFileSync } from "node:child_process";
import {
  hostname,
  type NetworkInterfaceInfo,
  networkInterfaces,
} from "node:os";

function isIpv4Family(family: NetworkInterfaceInfo["family"]): boolean {
  return family === "IPv4" || (family as unknown) === 4;
}

export function isExcludedIpv4(address: string): boolean {
  return (
    address.startsWith("127.") ||
    address.startsWith("169.254.") ||
    address === "0.0.0.0"
  );
}

function isPrivateLanIpv4(address: string): boolean {
  const parts = address.split(".").map((part) => Number.parseInt(part, 10));
  if (parts.length !== 4) {
    return false;
  }
  const [a, b] = parts;
  if (a === 192 && b === 168) {
    return true;
  }
  if (a === 10) {
    return true;
  }
  if (a === 172 && b !== undefined && b >= 16 && b <= 31) {
    return true;
  }
  return false;
}

export function isValidIpv4(address: string): boolean {
  const match = address.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) {
    return false;
  }
  return match.slice(1).every((part) => {
    const value = Number.parseInt(part, 10);
    return value >= 0 && value <= 255 && String(value) === part;
  });
}

export function getLocalHostName(): string {
  if (process.platform === "darwin") {
    try {
      const localHostName = execFileSync(
        "/usr/sbin/scutil",
        ["--get", "LocalHostName"],
        { encoding: "utf8", timeout: 1000 },
      ).trim();
      if (localHostName.length > 0) {
        return localHostName;
      }
    } catch {
      // Fall back to os.hostname() when scutil is unavailable.
    }
  }
  return hostname().trim();
}

export function filterLanIpv4Addresses(
  interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>,
): string[] {
  const addresses = new Set<string>();
  for (const entries of Object.values(interfaces)) {
    if (!entries) {
      continue;
    }
    for (const entry of entries) {
      if (
        entry.internal ||
        !isIpv4Family(entry.family) ||
        !isValidIpv4(entry.address) ||
        isExcludedIpv4(entry.address)
      ) {
        continue;
      }
      addresses.add(entry.address);
    }
  }

  return Array.from(addresses).sort((left, right) => {
    const leftPrivate = isPrivateLanIpv4(left) ? 0 : 1;
    const rightPrivate = isPrivateLanIpv4(right) ? 0 : 1;
    if (leftPrivate !== rightPrivate) {
      return leftPrivate - rightPrivate;
    }
    return left < right ? -1 : left > right ? 1 : 0;
  });
}

export function listLanIpv4Addresses(): string[] {
  return filterLanIpv4Addresses(networkInterfaces());
}
