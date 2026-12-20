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
  "invalid_request",
  "invalid_path",
  "invalid_content_type",
  "data_dir_overlap",
  "unsupported_engine",
  "invalid_system_json",
  "already_registered",
  "game_not_found",
  "not_configured",
]);
export type LibraryErrorCode = z.infer<typeof LibraryErrorCodeSchema>;

export const LibraryErrorResponseSchema = z.object({
  error: LibraryErrorCodeSchema,
});
export type LibraryErrorResponse = z.infer<typeof LibraryErrorResponseSchema>;

export const RelinkReasonSchema = z.enum([
  "multiple_missing_matches",
  "matched_available_game",
]);
export type RelinkReason = z.infer<typeof RelinkReasonSchema>;

export const RelinkCandidateSchema = z.object({
  folderPath: z.string().min(1),
  engine: GameEngineSchema,
  title: z.string(),
  candidateGameIds: z.array(z.string().min(1)).min(1),
  reason: RelinkReasonSchema,
});
export type RelinkCandidate = z.infer<typeof RelinkCandidateSchema>;

export const RelinkCandidatesResponseSchema = z.object({
  candidates: z.array(RelinkCandidateSchema),
});
export type RelinkCandidatesResponse = z.infer<
  typeof RelinkCandidatesResponseSchema
>;

export const ConfirmRelinkRequestSchema = z.object({
  folderPath: z.string().trim().min(1),
  gameId: z.string().min(1),
});
export type ConfirmRelinkRequest = z.infer<typeof ConfirmRelinkRequestSchema>;
