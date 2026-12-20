import { z } from "zod";

export const QrCodeDataSchema = z
  .object({
    size: z.number().int().positive(),
    path: z.string().min(1),
  })
  .strict();

export type QrCodeData = z.infer<typeof QrCodeDataSchema>;

export const HostDiscoveryResponseSchema = z
  .object({
    bonjourHost: z.string().min(1),
    bonjourUrl: z.string().url(),
    ipUrls: z.array(z.string().url()),
    port: z.number().int().min(1).max(65535),
    qr: QrCodeDataSchema,
    pin: z.string().regex(/^\d{6}$/),
  })
  .strict();

export type HostDiscoveryResponse = z.infer<typeof HostDiscoveryResponseSchema>;

export const DiscoveryErrorCodeSchema = z.enum([
  "not_configured",
  "loopback_only",
]);

export type DiscoveryErrorCode = z.infer<typeof DiscoveryErrorCodeSchema>;

export const DiscoveryErrorResponseSchema = z
  .object({
    error: DiscoveryErrorCodeSchema,
  })
  .strict();

export type DiscoveryErrorResponse = z.infer<
  typeof DiscoveryErrorResponseSchema
>;
