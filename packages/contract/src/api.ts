import { z } from "zod";

export const HostSettingsSchema = z.object({
  dropFolder: z.string().trim().min(1),
});

export type HostSettings = z.infer<typeof HostSettingsSchema>;

/**
 * Placeholder namespace for API request/response schemas added in later Issues.
 */
export type ApiEndpoints = Record<string, never>;
