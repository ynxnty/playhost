import { z } from "zod";

export const QrCodeDataSchema = z
  .object({
    size: z.number().int().positive(),
    path: z.string().min(1),
  })
  .strict();

export type QrCodeData = z.infer<typeof QrCodeDataSchema>;

const BARE_HTTP_ROOT_URL_PATTERN =
  /^http:\/\/([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*)(?::(\d{1,5}))?\/$/i;

const BareHttpRootUrlSchema = z
  .string()
  .url()
  .refine(
    (value) => {
      const match = value.match(BARE_HTTP_ROOT_URL_PATTERN);
      if (!match) {
        return false;
      }
      const portText = match[2];
      if (portText !== undefined) {
        const port = Number.parseInt(portText, 10);
        if (port < 1 || port > 65535) {
          return false;
        }
      }
      return true;
    },
    { message: "Discovery URL must be a bare http:// origin root URL" },
  );

export const HostDiscoveryResponseSchema = z
  .object({
    bonjourHost: z.string().min(1),
    bonjourUrl: BareHttpRootUrlSchema,
    ipUrls: z.array(BareHttpRootUrlSchema),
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
