import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveDataDir } from "../runtime";
import {
  DEVICE_COOKIE_NAME,
  DEVICE_COOKIE_TTL_SECONDS,
  PIN_LOCKOUT_DURATION_MS,
  PIN_MAX_FAILED_ATTEMPTS,
} from "./constants";
import { createAccessService } from "./guard";

const tempDirs: string[] = [];

function makeTempDataDir(): string {
  const root = mkdtempSync(join(tmpdir(), "playhost-access-test-"));
  tempDirs.push(root);
  return resolveDataDir({ overrideDir: join(root, "data") });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("createAccessService", () => {
  test("generates a 6-digit PIN and persists it across restarts", async () => {
    const dataDir = makeTempDataDir();
    const first = await createAccessService({ dataDir });
    const pin = first.getPin();
    expect(pin).toMatch(/^\d{6}$/);

    const second = await createAccessService({ dataDir });
    expect(second.getPin()).toBe(pin);
  });

  test("issues a 30-day HttpOnly device cookie on valid PIN and rejects tampered/expired tokens", async () => {
    const dataDir = makeTempDataDir();
    let nowMs = 1_700_000_000_000;
    const service = await createAccessService({ dataDir, now: () => nowMs });
    const pin = service.getPin();

    const result = service.verifyPinAttempt("192.168.1.20", pin);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") {
      throw new Error("Expected ok result");
    }

    expect(result.setCookieHeader).toContain(`${DEVICE_COOKIE_NAME}=`);
    expect(result.setCookieHeader).toContain("HttpOnly");
    expect(result.setCookieHeader).toContain("SameSite=Lax");
    expect(result.setCookieHeader).toContain(
      `Max-Age=${DEVICE_COOKIE_TTL_SECONDS}`,
    );
    expect(result.setCookieHeader).toContain("Path=/");

    const cookieHeader = `${DEVICE_COOKIE_NAME}=${result.token}`;
    expect(service.isDeviceCookieValid(cookieHeader)).toBe(true);
    expect(
      service.isDeviceCookieValid(`${DEVICE_COOKIE_NAME}=${result.token}0`),
    ).toBe(false);

    // Advance just past 30 days.
    nowMs += (DEVICE_COOKIE_TTL_SECONDS + 1) * 1000;
    expect(service.isDeviceCookieValid(cookieHeader)).toBe(false);
  });

  test("evaluates lockout before comparing PIN (R0005-4) and recovers after lockout duration", async () => {
    const dataDir = makeTempDataDir();
    let nowMs = 1_700_000_000_000;
    let compareCalls = 0;

    const service = await createAccessService({
      dataDir,
      now: () => nowMs,
      onCompare: () => {
        compareCalls += 1;
      },
    });
    const validPin = service.getPin();
    const wrongPin = validPin === "000000" ? "999999" : "000000";

    for (let i = 0; i < PIN_MAX_FAILED_ATTEMPTS; i += 1) {
      const attempt = service.verifyPinAttempt("192.168.1.30", wrongPin);
      expect(attempt.status).toBe("invalid");
    }
    expect(compareCalls).toBe(PIN_MAX_FAILED_ATTEMPTS);

    // Next attempt with the CORRECT pin must be blocked BEFORE comparison.
    const lockedAttempt = service.verifyPinAttempt("192.168.1.30", validPin);
    expect(lockedAttempt.status).toBe("locked");
    expect(compareCalls).toBe(PIN_MAX_FAILED_ATTEMPTS);
    if (lockedAttempt.status === "locked") {
      expect(lockedAttempt.retryAfterSeconds).toBeGreaterThan(0);
    }

    // Different IP is unaffected.
    const otherIp = service.verifyPinAttempt("192.168.1.31", validPin);
    expect(otherIp.status).toBe("ok");

    // Advance past lockout duration.
    nowMs += PIN_LOCKOUT_DURATION_MS + 1;
    const recovered = service.verifyPinAttempt("192.168.1.30", validPin);
    expect(recovered.status).toBe("ok");
  });
});
