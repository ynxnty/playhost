import { randomBytes } from "node:crypto";

/**
 * Single place where Game IDs are generated (R0008-2).
 * Uses 128 bits of CSPRNG randomness encoded as URL-safe base64url.
 */
export function generateGameId(): string {
  return randomBytes(16).toString("base64url");
}
