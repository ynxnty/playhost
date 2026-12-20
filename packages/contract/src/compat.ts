import { z } from "zod";
import { GameEngineSchema } from "./library";

export const PLAYHOST_GLOBAL_KEY = "__PLAYHOST__" as const;
export const PLAYHOST_COMPAT_APPLIED_KEY =
  "__PLAYHOST_COMPAT_APPLIED__" as const;

export const CompatRuntimeConfigSchema = z.object({
  gameId: z.string().min(1),
  engine: GameEngineSchema,
});
export type CompatRuntimeConfig = z.infer<typeof CompatRuntimeConfigSchema>;
