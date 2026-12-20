import { describe, expect, test } from "bun:test";
import {
  DiscoveryErrorResponseSchema,
  HostDiscoveryResponseSchema,
  QrCodeDataSchema,
} from "./discovery";

describe("discovery contract schemas", () => {
  const validPayload = {
    bonjourHost: "my-mac.local",
    bonjourUrl: "http://my-mac.local:3000/",
    ipUrls: ["http://192.168.1.10:3000/"],
    port: 3000,
    qr: {
      size: 33,
      path: "M4 4h7v1h-7z",
    },
    pin: "123456",
  };

  test("accepts valid discovery payloads and error responses", () => {
    expect(HostDiscoveryResponseSchema.parse(validPayload)).toEqual(
      validPayload,
    );
    expect(QrCodeDataSchema.parse(validPayload.qr)).toEqual(validPayload.qr);
    expect(
      DiscoveryErrorResponseSchema.parse({ error: "loopback_only" }),
    ).toEqual({ error: "loopback_only" });
    expect(
      DiscoveryErrorResponseSchema.parse({ error: "not_configured" }),
    ).toEqual({ error: "not_configured" });
  });

  test("rejects extra fields strictly", () => {
    expect(
      HostDiscoveryResponseSchema.safeParse({
        ...validPayload,
        extra: "nope",
      }).success,
    ).toBe(false);
    expect(
      QrCodeDataSchema.safeParse({
        ...validPayload.qr,
        extra: true,
      }).success,
    ).toBe(false);
    expect(
      DiscoveryErrorResponseSchema.safeParse({
        error: "loopback_only",
        extra: 1,
      }).success,
    ).toBe(false);
  });

  test("rejects invalid port, PIN, URLs, and QR data", () => {
    expect(
      HostDiscoveryResponseSchema.safeParse({
        ...validPayload,
        port: 0,
      }).success,
    ).toBe(false);
    expect(
      HostDiscoveryResponseSchema.safeParse({
        ...validPayload,
        port: 65536,
      }).success,
    ).toBe(false);
    expect(
      HostDiscoveryResponseSchema.safeParse({
        ...validPayload,
        pin: "12345",
      }).success,
    ).toBe(false);
    expect(
      HostDiscoveryResponseSchema.safeParse({
        ...validPayload,
        pin: "12345a",
      }).success,
    ).toBe(false);
    expect(
      HostDiscoveryResponseSchema.safeParse({
        ...validPayload,
        bonjourUrl: "not-a-url",
      }).success,
    ).toBe(false);
    expect(
      HostDiscoveryResponseSchema.safeParse({
        ...validPayload,
        ipUrls: ["not-a-url"],
      }).success,
    ).toBe(false);
    expect(
      HostDiscoveryResponseSchema.safeParse({
        ...validPayload,
        bonjourUrl: "http://my-mac.local:3000/?pin=123456",
      }).success,
    ).toBe(false);
    expect(
      HostDiscoveryResponseSchema.safeParse({
        ...validPayload,
        bonjourUrl: "http://my-mac.local:3000/#frag",
      }).success,
    ).toBe(false);
    expect(
      HostDiscoveryResponseSchema.safeParse({
        ...validPayload,
        bonjourUrl: "http://user:pass@my-mac.local:3000/",
      }).success,
    ).toBe(false);
    expect(
      HostDiscoveryResponseSchema.safeParse({
        ...validPayload,
        bonjourUrl: "https://my-mac.local:3000/",
      }).success,
    ).toBe(false);
    expect(
      HostDiscoveryResponseSchema.safeParse({
        ...validPayload,
        ipUrls: ["http://192.168.1.10:3000/subpath"],
      }).success,
    ).toBe(false);
    expect(
      QrCodeDataSchema.safeParse({
        size: 0,
        path: "M0 0h1v1h-1z",
      }).success,
    ).toBe(false);
    expect(
      QrCodeDataSchema.safeParse({
        size: 21,
        path: "",
      }).success,
    ).toBe(false);
    expect(
      DiscoveryErrorResponseSchema.safeParse({ error: "other" }).success,
    ).toBe(false);
  });
});
