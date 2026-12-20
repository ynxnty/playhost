import type { PublicGameSummary } from "@playhost/contract";
import { GameCard, sortGamesForLibrary } from "@/entities/game";

export interface LibraryShelfProps {
  games: readonly PublicGameSummary[];
  loading: boolean;
  isLoopback: boolean;
}

export function LibraryShelf({
  games,
  loading,
  isLoopback,
}: LibraryShelfProps) {
  if (loading) {
    return (
      <div
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
        aria-busy="true"
      >
        {["sk-1", "sk-2", "sk-3"].map((key) => (
          <div
            key={key}
            className="h-72 animate-pulse rounded-xl border border-border bg-muted/40"
          />
        ))}
      </div>
    );
  }

  if (games.length === 0) {
    return (
      <div
        className="rounded-xl border border-dashed border-border bg-card/50 p-8 text-center"
        data-testid="library-empty"
      >
        <p className="text-base font-medium">まだゲームが登録されていません</p>
        <p className="mt-2 text-sm text-muted-foreground">
          {isLoopback
            ? "ゲーム置き場にフォルダを置くか、下の登録フォームからゲームフォルダを指定してください。"
            : "ホスト上でゲームを登録すると、ここに表示されます。"}
        </p>
      </div>
    );
  }

  const sorted = sortGamesForLibrary(games);
  return (
    <div
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
      data-testid="library-grid"
    >
      {sorted.map((game) => (
        <GameCard key={game.id} game={game} />
      ))}
    </div>
  );
}
