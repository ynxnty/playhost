import { apiClient } from "@/shared/api";

export type RegisterGameOutcome =
  { status: "ok"; title: string } | { status: "error"; message: string };

function mapRegisterError(errorCode: string): string {
  switch (errorCode) {
    case "invalid_path":
      return "指定されたゲームフォルダが見つからないか、正しいフォルダではありません。";
    case "data_dir_overlap":
      return "データディレクトリと重なるフォルダは登録できません。";
    case "unsupported_engine":
      return "RPGツクールMV / MZ のゲームフォルダのみ登録できます。";
    case "invalid_system_json":
      return "System.json を読み取れませんでした。";
    case "already_registered":
      return "このゲームフォルダはすでに登録されています。";
    case "loopback_only":
      return "ゲームの登録はホスト自身からのみ行えます。";
    default:
      return "ゲームの登録に失敗しました。";
  }
}

export async function registerGameByPath(
  folderPath: string,
): Promise<RegisterGameOutcome> {
  const response = await apiClient.api.library.register.$post({
    json: { folderPath },
  });

  if (response.ok) {
    const body = await response.json();
    return { status: "ok", title: body.game.title };
  }

  const errorBody = await response.json().catch(() => null);
  const code =
    errorBody && "error" in errorBody && typeof errorBody.error === "string"
      ? errorBody.error
      : "";
  return { status: "error", message: mapRegisterError(code) };
}
