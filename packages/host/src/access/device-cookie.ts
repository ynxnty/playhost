import { createHmac, timingSafeEqual } from "node:crypto";
import { DEVICE_COOKIE_NAME, DEVICE_COOKIE_TTL_SECONDS } from "./constants";

function signPayload(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

export function createDeviceToken(secret: string, nowMs: number): string {
  const expiresAtSec = Math.floor(nowMs / 1000) + DEVICE_COOKIE_TTL_SECONDS;
  const payload = String(expiresAtSec);
  const signature = signPayload(secret, payload);
  return `${payload}.${signature}`;
}

export function verifyDeviceToken(
  secret: string,
  token: string,
  nowMs: number,
): boolean {
  const dotIndex = token.indexOf(".");
  if (dotIndex <= 0 || dotIndex !== token.lastIndexOf(".")) {
    return false;
  }
  const payload = token.slice(0, dotIndex);
  const signature = token.slice(dotIndex + 1);
  if (!/^\d+$/.test(payload) || !/^[0-9a-f]{64}$/.test(signature)) {
    return false;
  }
  const expected = signPayload(secret, payload);
  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(signature, "utf8");
  if (
    expectedBuf.length !== actualBuf.length ||
    !timingSafeEqual(expectedBuf, actualBuf)
  ) {
    return false;
  }
  const expiresAtSec = Number(payload);
  return expiresAtSec > Math.floor(nowMs / 1000);
}

export function extractCookieValue(
  cookieHeader: string | null | undefined,
  cookieName: string,
): string | null {
  if (!cookieHeader) {
    return null;
  }
  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const eqIndex = pair.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const name = pair.slice(0, eqIndex).trim();
    if (name === cookieName) {
      return pair.slice(eqIndex + 1).trim();
    }
  }
  return null;
}

export function buildDeviceSetCookieHeader(token: string): string {
  return `${DEVICE_COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DEVICE_COOKIE_TTL_SECONDS}`;
}
