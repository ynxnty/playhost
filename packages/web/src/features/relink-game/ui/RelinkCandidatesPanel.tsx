import type { RelinkCandidate } from "@playhost/contract";
import { useState } from "react";
import { Alert, AlertDescription, Button } from "@/shared/ui";
import { confirmRelink } from "../api/relink";

export interface RelinkCandidatesPanelProps {
  candidates: readonly RelinkCandidate[];
  onRelinked: () => void;
}

export function RelinkCandidatesPanel({
  candidates,
  onRelinked,
}: RelinkCandidatesPanelProps) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (candidates.length === 0) {
    return null;
  }

  const handleConfirm = async (folderPath: string, gameId: string) => {
    const key = `${folderPath}::${gameId}`;
    setBusyKey(key);
    setErrorMessage(null);
    try {
      const ok = await confirmRelink({ folderPath, gameId });
      if (!ok) {
        setErrorMessage("再関連付けに失敗しました。");
        return;
      }
      onRelinked();
    } catch {
      setErrorMessage("ホストへ接続できませんでした。");
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div
      className="flex flex-col gap-3 rounded-lg border border-border bg-muted/30 p-3"
      data-testid="relink-candidates-panel"
    >
      <p className="text-sm font-medium">再関連付けの候補があります</p>
      {errorMessage ? (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
      ) : null}
      {candidates.map((candidate) => (
        <div
          key={candidate.folderPath}
          className="flex flex-col gap-2 rounded-md border border-border bg-card p-3"
        >
          <p className="text-sm font-semibold">{candidate.title}</p>
          <p className="break-all text-xs text-muted-foreground">
            {candidate.folderPath}
          </p>
          <div className="flex flex-wrap gap-2">
            {candidate.candidateGameIds.map((gameId) => {
              const key = `${candidate.folderPath}::${gameId}`;
              return (
                <Button
                  key={gameId}
                  size="sm"
                  variant="outline"
                  disabled={busyKey !== null}
                  onClick={() => handleConfirm(candidate.folderPath, gameId)}
                >
                  {busyKey === key
                    ? "更新中..."
                    : `ゲーム ID ${gameId} に紐付ける`}
                </Button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
