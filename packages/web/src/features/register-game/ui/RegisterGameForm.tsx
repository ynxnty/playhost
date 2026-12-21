import { FolderPlus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Alert, AlertDescription, Button, Input } from "@/shared/ui";
import { registerGameByPath } from "../api/register-game";

export interface RegisterGameFormProps {
  onRegistered: () => void;
}

function normalizePastedFolderPath(input: string): string {
  const trimmed = input.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function RegisterGameForm({ onRegistered }: RegisterGameFormProps) {
  const [folderPath, setFolderPath] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = normalizePastedFolderPath(folderPath);
    if (trimmed.length === 0) {
      setFeedback({
        kind: "error",
        message: "ゲームフォルダのパスを入力してください。",
      });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      const outcome = await registerGameByPath(trimmed);
      if (outcome.status === "ok") {
        setFolderPath("");
        setFeedback({
          kind: "success",
          message: `「${outcome.title}」をライブラリに登録しました。`,
        });
        onRegistered();
        return;
      }
      setFeedback({ kind: "error", message: outcome.message });
    } catch {
      setFeedback({
        kind: "error",
        message: "ホストへ接続できませんでした。",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="flex flex-col gap-3"
      data-testid="register-game-form"
    >
      <div className="flex flex-col gap-2 sm:flex-row">
        <label htmlFor="folder-path-input" className="sr-only">
          ゲームフォルダのパス
        </label>
        <Input
          id="folder-path-input"
          name="folderPath"
          type="text"
          placeholder="C:\Games\MyGame や /Users/.../Games/MyGame"
          value={folderPath}
          onChange={(event) => setFolderPath(event.target.value)}
          aria-invalid={feedback?.kind === "error"}
          aria-describedby={feedback ? "register-feedback" : undefined}
          disabled={submitting}
        />
        <Button type="submit" disabled={submitting} className="sm:w-auto">
          <FolderPlus className="h-4 w-4" aria-hidden />
          {submitting ? "登録中..." : "パスを指定して登録"}
        </Button>
      </div>

      {feedback ? (
        <Alert
          id="register-feedback"
          variant={feedback.kind === "error" ? "destructive" : "default"}
          data-testid={`register-feedback-${feedback.kind}`}
        >
          <AlertDescription>{feedback.message}</AlertDescription>
        </Alert>
      ) : null}
    </form>
  );
}
