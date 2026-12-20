import {
  type GamePatchOperation,
  type PublicGameSummary,
  SafePluginNameSchema,
} from "@playhost/contract";
import { Plus, Save, Trash2 } from "lucide-react";
import {
  type FormEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { Alert, AlertDescription, Button, Input } from "@/shared/ui";
import { fetchGamePatch, saveGamePatch } from "../api/patches";

export interface GamePatchManagerProps {
  games: readonly PublicGameSummary[];
}

interface OperationEntry {
  id: number;
  op: GamePatchOperation;
}

type OpType = GamePatchOperation["type"];

const OP_TYPE_LABELS: Record<OpType, string> = {
  disable_plugin: "プラグインの無効化",
  set_plugin_params: "plugins.js のパラメータの上書き",
  replace_plugin_file: "プラグインのファイルの置き換え",
  inject_script: "任意の JS の差し込み",
};

function summarizeOperation(op: GamePatchOperation): string {
  switch (op.type) {
    case "disable_plugin":
      return `${op.pluginName} を無効化`;
    case "set_plugin_params":
      return `${op.pluginName} のパラメータ (${Object.keys(op.parameters).join(", ")})`;
    case "replace_plugin_file":
      return `${op.pluginName}.js を置き換え (${op.code.length} 文字)`;
    case "inject_script":
      return op.label
        ? `${op.label} (${op.code.length} 文字)`
        : `差し込み JS (${op.code.length} 文字)`;
  }
}

export function GamePatchManager({ games }: GamePatchManagerProps) {
  const [selectedGameId, setSelectedGameId] = useState<string>(
    () => games[0]?.id ?? "",
  );
  const [loadedGameId, setLoadedGameId] = useState<string>("");
  const [operations, setOperations] = useState<OperationEntry[]>([]);
  const nextOpIdRef = useRef(1);
  const selectedGameIdRef = useRef(selectedGameId);
  selectedGameIdRef.current = selectedGameId;
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [opType, setOpType] = useState<OpType>("disable_plugin");
  const [pluginName, setPluginName] = useState("");
  const [paramKey, setParamKey] = useState("");
  const [paramValue, setParamValue] = useState("");
  const [scriptLabel, setScriptLabel] = useState("");
  const [scriptCode, setScriptCode] = useState("");
  const [feedback, setFeedback] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (games.length === 0) {
      setSelectedGameId("");
      setOperations([]);
      return;
    }
    if (!games.some((g) => g.id === selectedGameId)) {
      setSelectedGameId(games[0]?.id ?? "");
    }
  }, [games, selectedGameId]);

  const loadPatch = useCallback(async (gameId: string) => {
    if (!gameId) {
      setOperations([]);
      return;
    }
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    const isCurrent = () =>
      mountedRef.current && requestIdRef.current === requestId;

    setLoading(true);
    setLoadedGameId("");
    setOperations([]);
    setFeedback(null);
    try {
      const patch = await fetchGamePatch(gameId);
      if (isCurrent()) {
        setOperations(
          patch.operations.map((op) => {
            const id = nextOpIdRef.current;
            nextOpIdRef.current += 1;
            return { id, op };
          }),
        );
        setLoadedGameId(gameId);
      }
    } catch (error) {
      if (isCurrent()) {
        setOperations([]);
        setLoadedGameId("");
        setFeedback({
          kind: "error",
          message:
            error instanceof Error
              ? error.message
              : "個別パッチの読み込みに失敗しました。",
        });
      }
    } finally {
      if (isCurrent()) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadPatch(selectedGameId);
  }, [selectedGameId, loadPatch]);

  const appendOperation = (op: GamePatchOperation) => {
    const id = nextOpIdRef.current;
    nextOpIdRef.current += 1;
    setOperations((prev) => [...prev, { id, op }]);
  };

  const handleAddOperation = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFeedback(null);

    if (opType === "disable_plugin") {
      const parsed = SafePluginNameSchema.safeParse(pluginName);
      if (!parsed.success) {
        setFeedback({
          kind: "error",
          message:
            "有効なプラグイン名を入力してください（/ \\ % や .. は使えません）。",
        });
        return;
      }
      appendOperation({ type: "disable_plugin", pluginName: parsed.data });
      setPluginName("");
      return;
    }

    if (opType === "set_plugin_params") {
      const parsed = SafePluginNameSchema.safeParse(pluginName);
      const key = paramKey.trim();
      if (!parsed.success || !key) {
        setFeedback({
          kind: "error",
          message: "有効なプラグイン名とパラメータ名を入力してください。",
        });
        return;
      }
      appendOperation({
        type: "set_plugin_params",
        pluginName: parsed.data,
        parameters: { [key]: paramValue },
      });
      setParamKey("");
      setParamValue("");
      return;
    }

    if (opType === "replace_plugin_file") {
      const parsed = SafePluginNameSchema.safeParse(pluginName);
      if (!parsed.success) {
        setFeedback({
          kind: "error",
          message:
            "有効なプラグイン名を入力してください（/ \\ % や .. は使えません）。",
        });
        return;
      }
      appendOperation({
        type: "replace_plugin_file",
        pluginName: parsed.data,
        code: scriptCode,
      });
      setPluginName("");
      setScriptCode("");
      return;
    }

    if (scriptCode.trim().length === 0) {
      setFeedback({
        kind: "error",
        message: "差し込む JS コードを入力してください。",
      });
      return;
    }
    const label = scriptLabel.trim();
    appendOperation({
      type: "inject_script",
      ...(label.length > 0 ? { label } : {}),
      code: scriptCode,
    });
    setScriptLabel("");
    setScriptCode("");
  };

  const handleSave = async () => {
    if (!selectedGameId || loadedGameId !== selectedGameId) {
      return;
    }
    const savingGameId = selectedGameId;
    const isCurrentSave = () =>
      mountedRef.current && selectedGameIdRef.current === savingGameId;
    setSaving(true);
    setFeedback(null);
    try {
      const outcome = await saveGamePatch(savingGameId, {
        version: 1,
        operations: operations.map((entry) => entry.op),
      });
      if (!isCurrentSave()) {
        return;
      }
      if (outcome.status === "ok") {
        setOperations(
          outcome.patch.operations.map((op) => {
            const id = nextOpIdRef.current;
            nextOpIdRef.current += 1;
            return { id, op };
          }),
        );
        setFeedback({
          kind: "success",
          message: "個別パッチを保存しました。",
        });
        return;
      }
      setFeedback({ kind: "error", message: outcome.message });
    } catch {
      if (isCurrentSave()) {
        setFeedback({
          kind: "error",
          message: "ホストへ接続できませんでした。",
        });
      }
    } finally {
      if (isCurrentSave()) {
        setSaving(false);
      }
    }
  };

  if (games.length === 0) {
    return (
      <p
        className="text-sm text-muted-foreground"
        data-testid="game-patch-empty"
      >
        登録済みのゲームがありません。
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4" data-testid="game-patch-manager">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="patch-game-select" className="text-sm font-medium">
          対象ゲーム
        </label>
        <select
          id="patch-game-select"
          value={selectedGameId}
          onChange={(event) => setSelectedGameId(event.target.value)}
          disabled={loading || saving}
          className="min-h-11 rounded-md border border-input bg-background px-3 py-2 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {games.map((game) => (
            <option key={game.id} value={game.id}>
              {game.title} ({game.engine.toUpperCase()})
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">
          現在の操作（{operations.length} 件）
        </p>
        {loading ? (
          <p className="text-sm text-muted-foreground">読み込み中...</p>
        ) : operations.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            個別パッチはまだ設定されていません。
          </p>
        ) : (
          <ul
            className="flex flex-col gap-2"
            data-testid="patch-operations-list"
          >
            {operations.map((entry, index) => (
              <li
                key={entry.id}
                className="flex items-center justify-between gap-3 rounded-md border border-border bg-muted/30 px-3 py-2 text-sm"
              >
                <div className="min-w-0">
                  <p className="font-medium">{OP_TYPE_LABELS[entry.op.type]}</p>
                  <p className="break-all text-xs text-muted-foreground">
                    {summarizeOperation(entry.op)}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    setOperations((prev) =>
                      prev.filter((item) => item.id !== entry.id),
                    )
                  }
                  disabled={saving}
                  aria-label={`操作 ${index + 1} を削除`}
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                  削除
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <form
        onSubmit={handleAddOperation}
        className="flex flex-col gap-3 rounded-lg border border-border bg-muted/20 p-3"
        data-testid="patch-op-form"
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="patch-op-type" className="text-sm font-medium">
            追加する操作
          </label>
          <select
            id="patch-op-type"
            value={opType}
            onChange={(event) => setOpType(event.target.value as OpType)}
            disabled={saving}
            className="min-h-11 rounded-md border border-input bg-background px-3 py-2 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="disable_plugin">プラグインの無効化</option>
            <option value="set_plugin_params">
              plugins.js のパラメータの上書き
            </option>
            <option value="replace_plugin_file">
              プラグインのファイルの置き換え
            </option>
            <option value="inject_script">任意の JS の差し込み</option>
          </select>
        </div>

        {opType !== "inject_script" ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="patch-plugin-name" className="text-sm font-medium">
              プラグイン名（拡張子なし）
            </label>
            <Input
              id="patch-plugin-name"
              type="text"
              value={pluginName}
              onChange={(event) => setPluginName(event.target.value)}
              placeholder="ExamplePlugin"
              aria-invalid={feedback?.kind === "error"}
              aria-describedby={feedback ? "patch-feedback" : undefined}
              disabled={saving}
            />
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="patch-script-label" className="text-sm font-medium">
              ラベル（任意）
            </label>
            <Input
              id="patch-script-label"
              type="text"
              value={scriptLabel}
              onChange={(event) => setScriptLabel(event.target.value)}
              placeholder="起動エラー回避"
              disabled={saving}
            />
          </div>
        )}

        {opType === "set_plugin_params" ? (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="patch-param-key" className="text-sm font-medium">
                パラメータ名
              </label>
              <Input
                id="patch-param-key"
                type="text"
                value={paramKey}
                onChange={(event) => setParamKey(event.target.value)}
                placeholder="mode"
                disabled={saving}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="patch-param-value"
                className="text-sm font-medium"
              >
                値
              </label>
              <Input
                id="patch-param-value"
                type="text"
                value={paramValue}
                onChange={(event) => setParamValue(event.target.value)}
                placeholder="safe"
                disabled={saving}
              />
            </div>
          </div>
        ) : null}

        {opType === "replace_plugin_file" || opType === "inject_script" ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="patch-script-code" className="text-sm font-medium">
              JavaScript コード
            </label>
            <textarea
              id="patch-script-code"
              rows={4}
              value={scriptCode}
              onChange={(event) => setScriptCode(event.target.value)}
              placeholder="// 共通パッチの後に実行されます"
              aria-invalid={feedback?.kind === "error"}
              aria-describedby={feedback ? "patch-feedback" : undefined}
              disabled={saving}
              className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="secondary" disabled={saving}>
            <Plus className="h-4 w-4" aria-hidden />
            操作を追加
          </Button>
          <Button
            type="button"
            onClick={() => void handleSave()}
            disabled={loading || saving || loadedGameId !== selectedGameId}
            data-testid="patch-save-button"
          >
            <Save className="h-4 w-4" aria-hidden />
            {saving ? "保存中..." : "個別パッチを保存"}
          </Button>
        </div>
      </form>

      {feedback ? (
        <Alert
          id="patch-feedback"
          variant={feedback.kind === "error" ? "destructive" : "default"}
          data-testid={`patch-feedback-${feedback.kind}`}
        >
          <AlertDescription>{feedback.message}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
