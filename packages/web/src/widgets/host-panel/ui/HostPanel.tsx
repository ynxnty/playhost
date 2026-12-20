import type {
  HostDiscoveryResponse,
  PublicGameSummary,
  RelinkCandidate,
} from "@playhost/contract";
import { HostDiscoveryCard } from "@/features/host-discovery";
import { GamePatchManager } from "@/features/manage-game-patch";
import { RegisterGameForm } from "@/features/register-game";
import { RelinkCandidatesPanel } from "@/features/relink-game";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui";

export interface HostPanelProps {
  discovery: HostDiscoveryResponse | null;
  games: readonly PublicGameSummary[];
  relinkCandidates: readonly RelinkCandidate[];
  onChanged: () => void;
}

export function HostPanel({
  discovery,
  games,
  relinkCandidates,
  onChanged,
}: HostPanelProps) {
  return (
    <section
      aria-label="ホスト専用の管理操作"
      className="flex flex-col gap-4"
      data-testid="host-panel"
    >
      {discovery ? <HostDiscoveryCard discovery={discovery} /> : null}

      <Card>
        <CardHeader>
          <CardTitle as="h2" className="text-lg">
            ゲームの登録
          </CardTitle>
          <CardDescription>
            ホスト上の展開済みゲームフォルダ（RPGツクールMV /
            MZ）をパス指定で登録します。
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <RegisterGameForm onRegistered={onChanged} />
          <RelinkCandidatesPanel
            candidates={relinkCandidates}
            onRelinked={onChanged}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle as="h2" className="text-lg">
            個別パッチの管理
          </CardTitle>
          <CardDescription>
            特定のゲームにだけ適用する個別パッチをデータディレクトリに保存します。適用順は
            共通パッチ → 個別パッチ です。
          </CardDescription>
        </CardHeader>
        <CardContent>
          <GamePatchManager games={games} />
        </CardContent>
      </Card>
    </section>
  );
}
