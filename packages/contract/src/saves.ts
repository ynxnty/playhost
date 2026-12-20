import { z } from "zod";

export const SaveSlotSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
export type SaveSlot = z.infer<typeof SaveSlotSchema>;

export const SaveSlotListResponseSchema = z.object({
  slots: z.array(SaveSlotSchema),
});
export type SaveSlotListResponse = z.infer<typeof SaveSlotListResponseSchema>;

export const SaveDataPayloadSchema = z.object({
  data: z.string(),
});
export type SaveDataPayload = z.infer<typeof SaveDataPayloadSchema>;

export const SaveDataResponseSchema = z.object({
  slot: SaveSlotSchema,
  data: z.string(),
  updatedAt: z.string(),
});
export type SaveDataResponse = z.infer<typeof SaveDataResponseSchema>;

export const SaveWriteResponseSchema = z.object({
  slot: SaveSlotSchema,
  updatedAt: z.string(),
});
export type SaveWriteResponse = z.infer<typeof SaveWriteResponseSchema>;

export const SaveErrorCodeSchema = z.enum([
  "game_not_found",
  "invalid_slot",
  "invalid_payload",
  "save_not_found",
  "not_configured",
]);
export type SaveErrorCode = z.infer<typeof SaveErrorCodeSchema>;

export const SaveErrorResponseSchema = z.object({
  error: SaveErrorCodeSchema,
});
export type SaveErrorResponse = z.infer<typeof SaveErrorResponseSchema>;
