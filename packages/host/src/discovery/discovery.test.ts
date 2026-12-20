import { describe, expect, test } from "bun:test";
import { encodeQrCode } from "./qr";
import { createDiscoveryService } from "./service";
import { buildHostDiscoveryUrls, normalizeBonjourHost } from "./url";

describe("host discovery URL builder and QR encoder (R0011-1)", () => {
  test("normalizes hostnames into valid .local Bonjour names", () => {
    expect(normalizeBonjourHost("MyMac")).toBe("mymac.local");
    expect(normalizeBonjourHost("MyMac.local")).toBe("mymac.local");
    expect(normalizeBonjourHost("MyMac.LOCAL.")).toBe("mymac.local");
    expect(normalizeBonjourHost("MyMac.lan.example")).toBe("mymac.local");
    expect(normalizeBonjourHost("  Mac mini_2026!  ")).toBe(
      "mac-mini-2026.local",
    );
    expect(normalizeBonjourHost("---!!!---")).toBe("playhost.local");
    expect(normalizeBonjourHost("")).toBe("playhost.local");
    expect(normalizeBonjourHost("a".repeat(80))).toBe(
      `${"a".repeat(63)}.local`,
    );
  });

  test("builds bare root Bonjour and IPv4 URLs for default port 80 and custom ports", () => {
    expect(
      buildHostDiscoveryUrls({
        localHostName: "living-room.local",
        port: 80,
        lanIpv4Addresses: [
          "192.168.1.20",
          "192.168.1.20",
          "127.0.0.1",
          "169.254.1.5",
          "0.0.0.0",
          "not-an-ip",
          "999.1.1.1",
          " 10.0.0.8 ",
        ],
      }),
    ).toEqual({
      bonjourHost: "living-room.local",
      bonjourUrl: "http://living-room.local/",
      ipUrls: ["http://192.168.1.20/", "http://10.0.0.8/"],
      port: 80,
    });

    expect(
      buildHostDiscoveryUrls({
        localHostName: "studio",
        port: 4321,
        lanIpv4Addresses: ["192.168.10.5"],
      }),
    ).toEqual({
      bonjourHost: "studio.local",
      bonjourUrl: "http://studio.local:4321/",
      ipUrls: ["http://192.168.10.5:4321/"],
      port: 4321,
    });

    expect(() =>
      buildHostDiscoveryUrls({
        localHostName: "studio",
        port: 0,
        lanIpv4Addresses: [],
      }),
    ).toThrow(RangeError);
    expect(() =>
      buildHostDiscoveryUrls({
        localHostName: "studio",
        port: 65536,
        lanIpv4Addresses: [],
      }),
    ).toThrow(RangeError);
  });

  test("never includes query strings, fragments, credentials, PIN, or cookie in discovery URLs or QR payload", () => {
    const samplePin = "482913";
    const sampleCookie = "playhost_device=secret-token";
    const service = createDiscoveryService({
      getPort: () => 8787,
      getLocalHostName: () =>
        `user:pass@Demo-Mac.local?pin=${samplePin}&cookie=${sampleCookie}#frag`,
      getLanIpv4Addresses: () => [
        "192.168.1.42",
        `192.168.1.99?pin=${samplePin}`,
        `http://192.168.1.88/`,
      ],
    });

    const info = service.getDiscoveryInfo();
    expect(info.bonjourHost).toBe("userpassdemo-mac.local");
    expect(new URL(info.bonjourUrl).hostname).toBe(info.bonjourHost);
    expect(info.ipUrls).toEqual(["http://192.168.1.42:8787/"]);
    const allUrls = [info.bonjourUrl, ...info.ipUrls];
    for (const rawUrl of allUrls) {
      const parsed = new URL(rawUrl);
      expect(parsed.pathname).toBe("/");
      expect(parsed.search).toBe("");
      expect(parsed.hash).toBe("");
      expect(parsed.username).toBe("");
      expect(parsed.password).toBe("");
      expect(rawUrl).not.toContain(samplePin);
      expect(rawUrl).not.toContain(sampleCookie);
    }

    expect(info.qr).toEqual(encodeQrCode(info.bonjourUrl));
    expect(info.qr).not.toEqual(
      encodeQrCode(`${info.bonjourUrl}?pin=${samplePin}`),
    );
  });

  test("encodes QR matrix with merged dark module path and rejects empty text", () => {
    expect(() => encodeQrCode("")).toThrow();
    const qr = encodeQrCode("http://demo-mac.local:8787/");
    expect(qr.size).toBeGreaterThan(21);
    expect(qr.path.startsWith("M")).toBe(true);
  });
});
