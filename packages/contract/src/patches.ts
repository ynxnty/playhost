import { z } from "zod";

function isSafePluginName(name: string): boolean {
  if (name === "." || name === ".." || name.includes("..")) {
    return false;
  }
  if (
    name.includes("/") ||
    name.includes("\\") ||
    name.includes("%") ||
    name.includes("\0")
  ) {
    return false;
  }
  for (let i = 0; i < name.length; i += 1) {
    const code = name.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return false;
    }
  }
  return true;
}

export const SafePluginNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .refine(isSafePluginName, {
    message:
      "Plugin name must not contain path separators, %, control characters, or traversal segments",
  });

export const DisablePluginOpSchema = z
  .object({
    type: z.literal("disable_plugin"),
    pluginName: SafePluginNameSchema,
  })
  .strict();

export const SetPluginParamsOpSchema = z
  .object({
    type: z.literal("set_plugin_params"),
    pluginName: SafePluginNameSchema,
    parameters: z.record(z.string(), z.string()),
  })
  .strict();

export const ReplacePluginFileOpSchema = z
  .object({
    type: z.literal("replace_plugin_file"),
    pluginName: SafePluginNameSchema,
    code: z.string(),
  })
  .strict();

export const InjectScriptOpSchema = z
  .object({
    type: z.literal("inject_script"),
    label: z.string().trim().min(1).max(100).optional(),
    code: z
      .string()
      .min(1)
      .refine((s) => s.trim().length > 0, {
        message: "Injected script code must not be whitespace-only",
      }),
  })
  .strict();

export const GamePatchOperationSchema = z.discriminatedUnion("type", [
  DisablePluginOpSchema,
  SetPluginParamsOpSchema,
  ReplacePluginFileOpSchema,
  InjectScriptOpSchema,
]);
export type GamePatchOperation = z.infer<typeof GamePatchOperationSchema>;

export const GamePatchConfigSchema = z
  .object({
    version: z.literal(1),
    operations: z.array(GamePatchOperationSchema),
  })
  .strict();
export type GamePatchConfig = z.infer<typeof GamePatchConfigSchema>;

export const UpdateGamePatchRequestSchema = GamePatchConfigSchema;
export type UpdateGamePatchRequest = z.infer<
  typeof UpdateGamePatchRequestSchema
>;

export const GamePatchResponseSchema = z.object({
  gameId: z.string().min(1),
  patch: GamePatchConfigSchema,
});
export type GamePatchResponse = z.infer<typeof GamePatchResponseSchema>;

export const PatchErrorCodeSchema = z.enum([
  "invalid_content_type",
  "invalid_patch",
  "game_not_found",
  "not_configured",
]);
export type PatchErrorCode = z.infer<typeof PatchErrorCodeSchema>;

export const PatchErrorResponseSchema = z.object({
  error: PatchErrorCodeSchema,
});
export type PatchErrorResponse = z.infer<typeof PatchErrorResponseSchema>;
