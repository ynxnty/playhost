import { z } from "zod";
import { GameEngineSchema } from "./library";

export {
  PLAYHOST_COMPAT_APPLIED_KEY,
  PLAYHOST_GLOBAL_KEY,
} from "./compat-keys";

export const CompatRuntimeConfigSchema = z.object({
  gameId: z.string().min(1),
  engine: GameEngineSchema,
});
export type CompatRuntimeConfig = z.infer<typeof CompatRuntimeConfigSchema>;
