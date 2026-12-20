import type { RelinkCandidate } from "@playhost/contract";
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
  relinkCandidates: readonly RelinkCandidate[];
  onChanged: () => void;
}

export function HostPanel({ relinkCandidates, onChanged }: HostPanelProps) {
  return (
    <section
      aria-label="ホスト専用の管理操作"
      className="flex flex-col gap-4"
      data-testid="host-panel"
    >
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
    </section>
  );
}
