import type { PublicGameSummary } from "@playhost/contract";

export function formatLastPlayedAt(iso: string | null): string {
  if (!iso) {
    return "未プレイ";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "未プレイ";
  }
  return new Intl.DateTimeFormat("ja-JP", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function toTimestamp(iso: string | null): number {
  if (!iso) {
    return 0;
  }
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

export function sortGamesForLibrary(
  games: readonly PublicGameSummary[],
): PublicGameSummary[] {
  return [...games].sort((a, b) => {
    const aPlayed = toTimestamp(a.lastPlayedAt);
    const bPlayed = toTimestamp(b.lastPlayedAt);
    if (aPlayed !== bPlayed) {
      return bPlayed - aPlayed;
    }
    return toTimestamp(b.registeredAt) - toTimestamp(a.registeredAt);
  });
}
