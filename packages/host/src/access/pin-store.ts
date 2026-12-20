import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { join } from "node:path";
import { readJsonFile, resolveDataDir, writeJsonFile } from "../runtime";
import { PIN_LENGTH } from "./constants";

const ACCESS_STATE_FILE_NAME = "access.json";
const PIN_PATTERN = new RegExp(`^\\d{${PIN_LENGTH}}$`);

export interface AccessState {
  pin: string;
  cookieSecret: string;
}

export function generatePin(): string {
  const max = 10 ** PIN_LENGTH;
  return randomInt(0, max).toString().padStart(PIN_LENGTH, "0");
}

function generateCookieSecret(): string {
  return randomBytes(32).toString("hex");
}

function isValidAccessState(value: unknown): value is AccessState {
  if (!value || typeof value !== "object") {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.pin === "string" &&
    PIN_PATTERN.test(candidate.pin) &&
    typeof candidate.cookieSecret === "string" &&
    candidate.cookieSecret.length >= 32
  );
}

export async function loadOrCreateAccessState(options?: {
  dataDir?: string;
}): Promise<AccessState> {
  const dataDir = resolveDataDir(
    options?.dataDir !== undefined
      ? { overrideDir: options.dataDir }
      : undefined,
  );
  const filePath = join(dataDir, ACCESS_STATE_FILE_NAME);
  const existing = await readJsonFile<unknown>(filePath);
  if (isValidAccessState(existing)) {
    return existing;
  }
  const created: AccessState = {
    pin: generatePin(),
    cookieSecret: generateCookieSecret(),
  };
  await writeJsonFile(filePath, created, { mode: 0o600 });
  return created;
}

export function verifyPinConstantTime(
  expectedPin: string,
  candidatePin: string,
): boolean {
  const expected = Buffer.from(expectedPin, "utf8");
  const candidate = Buffer.from(candidatePin, "utf8");
  if (expected.length !== candidate.length) {
    return false;
  }
  return timingSafeEqual(expected, candidate);
}
