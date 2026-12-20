import type { PublicGameSummary } from "@playhost/contract";
import { apiClient } from "@/shared/api";

export async function fetchLibrary(): Promise<
  PublicGameSummary[] | "pin_required"
> {
  const response = await apiClient.api.library.$get();
  // createAccessMiddleware can return 401 outside Hono's per-route return union.
  const status: number = response.status;
  if (status === 401) {
    return "pin_required";
  }
  if (!response.ok) {
    throw new Error(`ライブラリを取得できませんでした (${status})`);
  }
  const data = await response.json();
  return data.games;
}

export function getGameThumbnailUrl(gameId: string): string {
  return `/api/games/${encodeURIComponent(gameId)}/thumbnail`;
}

export function getGameLaunchUrl(gameId: string): string {
  return `/games/${encodeURIComponent(gameId)}/`;
}
