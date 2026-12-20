import { z } from "zod";

export const GameEngineSchema = z.enum(["mv", "mz"]);
export type GameEngine = z.infer<typeof GameEngineSchema>;

export const GameStatusSchema = z.enum(["available", "missing"]);
export type GameStatus = z.infer<typeof GameStatusSchema>;

export const GameFingerprintSchema = z.object({
  engine: GameEngineSchema,
  gameTitle: z.string(),
  versionId: z.number().nullable(),
  hasEncryptedImages: z.boolean(),
  hasEncryptedAudio: z.boolean(),
  hasEncryptionKey: z.boolean(),
});
export type GameFingerprint = z.infer<typeof GameFingerprintSchema>;

export const RegisteredGameSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  engine: GameEngineSchema,
  folderPath: z.string().min(1),
  contentRootPath: z.string().min(1),
  status: GameStatusSchema,
  fingerprint: GameFingerprintSchema,
  registeredAt: z.string(),
  lastPlayedAt: z.string().nullable(),
});
export type RegisteredGame = z.infer<typeof RegisteredGameSchema>;

export const PublicGameSummarySchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  engine: GameEngineSchema,
  status: GameStatusSchema,
  registeredAt: z.string(),
  lastPlayedAt: z.string().nullable(),
});
export type PublicGameSummary = z.infer<typeof PublicGameSummarySchema>;

export const RegisterGameRequestSchema = z.object({
  folderPath: z.string().trim().min(1),
});
export type RegisterGameRequest = z.infer<typeof RegisterGameRequestSchema>;

export const RegisterGameResponseSchema = z.object({
  game: RegisteredGameSchema,
});
export type RegisterGameResponse = z.infer<typeof RegisterGameResponseSchema>;

export const LibraryListResponseSchema = z.object({
  games: z.array(RegisteredGameSchema),
});
export type LibraryListResponse = z.infer<typeof LibraryListResponseSchema>;

export const PublicLibraryListResponseSchema = z.object({
  games: z.array(PublicGameSummarySchema),
});
export type PublicLibraryListResponse = z.infer<
  typeof PublicLibraryListResponseSchema
>;

export const LibraryErrorCodeSchema = z.enum([
  "invalid_path",
  "invalid_content_type",
  "data_dir_overlap",
  "unsupported_engine",
  "invalid_system_json",
  "already_registered",
  "not_configured",
]);
export type LibraryErrorCode = z.infer<typeof LibraryErrorCodeSchema>;

export const LibraryErrorResponseSchema = z.object({
  error: LibraryErrorCodeSchema,
});
export type LibraryErrorResponse = z.infer<typeof LibraryErrorResponseSchema>;
