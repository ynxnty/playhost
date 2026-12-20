import {
  type GamePatchConfig,
  GamePatchResponseSchema,
} from "@playhost/contract";
import { apiClient } from "@/shared/api";

export async function fetchGamePatch(gameId: string): Promise<GamePatchConfig> {
  const response = await apiClient.api.games[":gameId"].patch.$get({
    param: { gameId },
  });
  if (!response.ok) {
    throw new Error(`個別パッチを読み込めませんでした (${response.status})`);
  }
  const body = await response.json();
  return body.patch;
}

export type SaveGamePatchOutcome =
  | { status: "ok"; patch: GamePatchConfig }
  | { status: "error"; message: string };

export async function saveGamePatch(
  gameId: string,
  patch: GamePatchConfig,
): Promise<SaveGamePatchOutcome> {
  const response = await fetch(
    `/api/games/${encodeURIComponent(gameId)}/patch`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    },
  );

  if (response.ok) {
    const parsed = GamePatchResponseSchema.safeParse(await response.json());
    if (!parsed.success) {
      return {
        status: "error",
        message: "個別パッチの応答形式が不正です。",
      };
    }
    return { status: "ok", patch: parsed.data.patch };
  }

  const errorBody = (await response.json().catch(() => null)) as {
    error?: unknown;
  } | null;
  const code = typeof errorBody?.error === "string" ? errorBody.error : "";
  if (code === "invalid_patch") {
    return {
      status: "error",
      message: "個別パッチの内容がスキーマに合っていません。",
    };
  }
  if (code === "game_not_found") {
    return { status: "error", message: "対象のゲームが見つかりません。" };
  }
  return {
    status: "error",
    message: `個別パッチの保存に失敗しました (${response.status})`,
  };
}
