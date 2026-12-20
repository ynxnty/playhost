export interface PinLockStatus {
  locked: boolean;
  retryAfterSeconds: number;
}

interface FailureRecord {
  count: number;
  lockedUntilMs: number | null;
}

export interface PinLockout {
  checkLock: (key: string) => PinLockStatus;
  recordFailure: (key: string) => PinLockStatus;
  reset: (key: string) => void;
}

export function createPinLockout(options: {
  maxAttempts: number;
  lockoutDurationMs: number;
  now: () => number;
}): PinLockout {
  const { maxAttempts, lockoutDurationMs, now } = options;
  const records = new Map<string, FailureRecord>();

  function checkLock(key: string): PinLockStatus {
    const record = records.get(key);
    if (!record || record.lockedUntilMs === null) {
      return { locked: false, retryAfterSeconds: 0 };
    }
    const remainingMs = record.lockedUntilMs - now();
    if (remainingMs <= 0) {
      records.delete(key);
      return { locked: false, retryAfterSeconds: 0 };
    }
    return {
      locked: true,
      retryAfterSeconds: Math.max(1, Math.ceil(remainingMs / 1000)),
    };
  }

  function recordFailure(key: string): PinLockStatus {
    const existing = records.get(key);
    const nextCount = (existing?.count ?? 0) + 1;
    if (nextCount >= maxAttempts) {
      const lockedUntilMs = now() + lockoutDurationMs;
      records.set(key, { count: nextCount, lockedUntilMs });
      return {
        locked: true,
        retryAfterSeconds: Math.max(1, Math.ceil(lockoutDurationMs / 1000)),
      };
    }
    records.set(key, { count: nextCount, lockedUntilMs: null });
    return { locked: false, retryAfterSeconds: 0 };
  }

  function reset(key: string): void {
    records.delete(key);
  }

  return { checkLock, recordFailure, reset };
}
