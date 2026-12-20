import { describe, expect, test } from "bun:test";
import type { NetworkInterfaceInfo } from "node:os";
import {
  filterLanIpv4Addresses,
  getLocalHostName,
  listLanIpv4Addresses,
} from "./network";

function makeEntry(
  overrides: Partial<NetworkInterfaceInfo> &
    Pick<NetworkInterfaceInfo, "address" | "family" | "internal">,
): NetworkInterfaceInfo {
  return {
    netmask: "255.255.255.0",
    mac: "00:00:00:00:00:00",
    cidr: null,
    ...overrides,
  } as NetworkInterfaceInfo;
}

describe("runtime network helpers", () => {
  test("filters non-internal IPv4 addresses, deduplicates, and prioritizes private LAN ranges", () => {
    const result = filterLanIpv4Addresses({
      lo0: [
        makeEntry({ address: "127.0.0.1", family: "IPv4", internal: true }),
        makeEntry({ address: "::1", family: "IPv6", internal: true }),
      ],
      en0: [
        makeEntry({ address: "192.168.1.25", family: "IPv4", internal: false }),
        makeEntry({ address: "169.254.12.3", family: "IPv4", internal: false }),
        makeEntry({ address: "fe80::1", family: "IPv6", internal: false }),
      ],
      en1: [
        makeEntry({ address: "192.168.1.25", family: "IPv4", internal: false }),
        makeEntry({ address: "10.0.0.5", family: "IPv4", internal: false }),
        makeEntry({ address: "203.0.113.10", family: "IPv4", internal: false }),
        makeEntry({ address: "172.16.0.4", family: "IPv4", internal: false }),
        makeEntry({ address: "172.32.0.1", family: "IPv4", internal: false }),
        makeEntry({ address: "127.0.0.2", family: "IPv4", internal: false }),
        makeEntry({ address: "0.0.0.0", family: "IPv4", internal: false }),
      ],
      legacy: [
        makeEntry({
          address: "192.168.0.2",
          family: 4 as unknown as "IPv4",
          internal: false,
        }),
      ],
    });

    expect(result).toEqual([
      "10.0.0.5",
      "172.16.0.4",
      "192.168.0.2",
      "192.168.1.25",
      "172.32.0.1",
      "203.0.113.10",
    ]);
  });

  test("returns a non-empty local hostname and array of LAN IPv4 addresses", () => {
    expect(getLocalHostName().length).toBeGreaterThan(0);
    expect(Array.isArray(listLanIpv4Addresses())).toBe(true);
  });
});
