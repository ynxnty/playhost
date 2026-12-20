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

export function sortGamesForLibrary(
  games: readonly PublicGameSummary[],
): PublicGameSummary[] {
  return [...games].sort((a, b) => {
    const aPlayed = a.lastPlayedAt ? Date.parse(a.lastPlayedAt) : 0;
    const bPlayed = b.lastPlayedAt ? Date.parse(b.lastPlayedAt) : 0;
    if (aPlayed !== bPlayed) {
      return bPlayed - aPlayed;
    }
    const aReg = Date.parse(a.registeredAt);
    const bReg = Date.parse(b.registeredAt);
    return (Number.isNaN(bReg) ? 0 : bReg) - (Number.isNaN(aReg) ? 0 : aReg);
  });
}
