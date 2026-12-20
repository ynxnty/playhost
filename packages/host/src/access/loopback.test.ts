import { describe, expect, test } from "bun:test";
import { isPublicAllowlistedPath } from "./constants";
import { isLoopbackAddress } from "./loopback";

describe("isLoopbackAddress (R0005-3)", () => {
  test("accepts valid IPv4, IPv6, and IPv4-mapped loopback addresses", () => {
    for (const addr of [
      "127.0.0.1",
      "127.0.1.1",
      "127.255.255.254",
      "::1",
      "[::1]",
      "0:0:0:0:0:0:0:1",
      "::ffff:127.0.0.1",
      "::ffff:127.255.0.1",
    ]) {
      expect(isLoopbackAddress(addr)).toBe(true);
    }
  });

  test("rejects non-loopback, malformed, empty, and hostname values", () => {
    for (const addr of [
      "",
      null,
      undefined,
      "192.168.1.10",
      "10.0.0.5",
      "0.0.0.0",
      "::",
      "127.0.0.999",
      "127.0.0.1.1",
      "128.0.0.1",
      "::ffff:192.168.1.1",
      "localhost",
    ]) {
      expect(isLoopbackAddress(addr)).toBe(false);
    }
  });
});

describe("isPublicAllowlistedPath (R0005-1)", () => {
  test("allows only explicit PIN screen, access endpoints, manifest, favicon, and /assets/*", () => {
    for (const path of [
      "/pin",
      "/api/access/status",
      "/api/access/verify",
      "/manifest.webmanifest",
      "/favicon.ico",
      "/assets/main.js",
      "/assets/styles/app.css",
    ]) {
      expect(isPublicAllowlistedPath(path)).toBe(true);
    }
  });

  test("denies library, games, saves, other API routes, and traversal attempts", () => {
    for (const path of [
      "/",
      "/games/abc/index.html",
      "/games/abc/img/title.png",
      "/api/library",
      "/api/saves/abc/1",
      "/pin/../games/abc",
      "/assets/../games/abc/index.html",
      "/assets/%2e%2e/games/abc/index.html",
      "/assets\\..\\games\\abc",
    ]) {
      expect(isPublicAllowlistedPath(path)).toBe(false);
    }
  });
});
