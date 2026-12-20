import { z } from "zod";

export const PinVerifyRequestSchema = z.object({
  pin: z.string().regex(/^\d{6}$/),
});

export type PinVerifyRequest = z.infer<typeof PinVerifyRequestSchema>;

export const PinVerifyResponseSchema = z.object({
  ok: z.literal(true),
});

export type PinVerifyResponse = z.infer<typeof PinVerifyResponseSchema>;

export const AccessStatusResponseSchema = z.object({
  authenticated: z.boolean(),
  isLoopback: z.boolean(),
});

export type AccessStatusResponse = z.infer<typeof AccessStatusResponseSchema>;

export const AccessErrorCodeSchema = z.enum([
  "invalid_pin",
  "locked",
  "pin_required",
  "loopback_only",
]);

export type AccessErrorCode = z.infer<typeof AccessErrorCodeSchema>;

export const AccessErrorResponseSchema = z.object({
  error: AccessErrorCodeSchema,
  retryAfterSeconds: z.number().int().positive().optional(),
});

export type AccessErrorResponse = z.infer<typeof AccessErrorResponseSchema>;
