import {
  DEVICE_COOKIE_NAME,
  PIN_LOCKOUT_DURATION_MS,
  PIN_MAX_FAILED_ATTEMPTS,
} from "./constants";
import {
  buildDeviceSetCookieHeader,
  createDeviceToken,
  extractCookieValue,
  verifyDeviceToken,
} from "./device-cookie";
import { createPinLockout } from "./lockout";
import { loadOrCreateAccessState, verifyPinConstantTime } from "./pin-store";

export type VerifyPinResult =
  | { status: "ok"; token: string; setCookieHeader: string }
  | { status: "invalid" }
  | { status: "locked"; retryAfterSeconds: number };

export interface AccessService {
  getPin: () => string;
  isDeviceCookieValid: (cookieHeader: string | null | undefined) => boolean;
  verifyPinAttempt: (
    remoteKey: string,
    candidatePin: string,
  ) => VerifyPinResult;
}

export async function createAccessService(options?: {
  dataDir?: string;
  now?: () => number;
  onCompare?: () => void;
}): Promise<AccessService> {
  const now = options?.now ?? (() => Date.now());
  const state = await loadOrCreateAccessState({ dataDir: options?.dataDir });
  const lockout = createPinLockout({
    maxAttempts: PIN_MAX_FAILED_ATTEMPTS,
    lockoutDurationMs: PIN_LOCKOUT_DURATION_MS,
    now,
  });

  return {
    getPin: () => state.pin,
    isDeviceCookieValid: (cookieHeader) => {
      const token = extractCookieValue(cookieHeader, DEVICE_COOKIE_NAME);
      if (!token) {
        return false;
      }
      return verifyDeviceToken(state.cookieSecret, token, now());
    },
    verifyPinAttempt: (remoteKey, candidatePin) => {
      // R0005-4: Always evaluate lockout BEFORE comparing the PIN.
      const lockStatus = lockout.checkLock(remoteKey);
      if (lockStatus.locked) {
        return {
          status: "locked",
          retryAfterSeconds: lockStatus.retryAfterSeconds,
        };
      }

      options?.onCompare?.();
      if (!verifyPinConstantTime(state.pin, candidatePin)) {
        lockout.recordFailure(remoteKey);
        return { status: "invalid" };
      }

      lockout.reset(remoteKey);
      const token = createDeviceToken(state.cookieSecret, now());
      return {
        status: "ok",
        token,
        setCookieHeader: buildDeviceSetCookieHeader(token),
      };
    },
  };
}
