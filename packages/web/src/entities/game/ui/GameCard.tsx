import type { PublicGameSummary } from "@playhost/contract";
import { AlertTriangle, Gamepad2, Play } from "lucide-react";
import { useState } from "react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/shared/ui";
import { getGameLaunchUrl, getGameThumbnailUrl } from "../api/library";
import { formatLastPlayedAt } from "../model/format";

export interface GameCardProps {
  game: PublicGameSummary;
}

export function GameCard({ game }: GameCardProps) {
  const [thumbnailFailed, setThumbnailFailed] = useState(false);
  const isMissing = game.status === "missing";
  const lastPlayedLabel = formatLastPlayedAt(game.lastPlayedAt);

  return (
    <Card
      data-testid={`game-card-${game.id}`}
      data-game-status={game.status}
      className={`flex flex-col overflow-hidden transition-colors ${
        isMissing
          ? "border-destructive/40 opacity-85"
          : "hover:border-primary/50"
      }`}
    >
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-muted">
        {!isMissing && !thumbnailFailed ? (
          <img
            src={getGameThumbnailUrl(game.id)}
            alt={game.title}
            className="h-full w-full object-cover"
            loading="lazy"
            onError={() => setThumbnailFailed(true)}
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center text-muted-foreground">
            {isMissing ? (
              <AlertTriangle className="h-8 w-8 text-destructive" aria-hidden />
            ) : (
              <Gamepad2 className="h-8 w-8" aria-hidden />
            )}
            <span className="line-clamp-2 text-xs">{game.title}</span>
          </div>
        )}
        <div className="absolute top-2 right-2 flex gap-1.5">
          <Badge variant="secondary" className="uppercase">
            {game.engine}
          </Badge>
          {isMissing ? <Badge variant="destructive">行方不明</Badge> : null}
        </div>
      </div>

      <CardHeader className="pb-2">
        <CardTitle as="h2" className="line-clamp-2 text-base">
          {game.title}
        </CardTitle>
      </CardHeader>

      <CardContent className="flex-1 text-xs text-muted-foreground">
        <p data-testid={`game-last-played-${game.id}`}>
          最後に遊んだ日時：{lastPlayedLabel}
        </p>
      </CardContent>

      <CardFooter>
        {isMissing ? (
          <Button variant="outline" className="w-full" disabled>
            ゲームフォルダが見つかりません
          </Button>
        ) : (
          <Button asChild className="w-full">
            <a href={getGameLaunchUrl(game.id)}>
              <Play className="h-4 w-4" aria-hidden />
              遊ぶ
            </a>
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}
