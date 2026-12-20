# PlayHost 要件（MVP）

用語は [GLOSSARY.md](../GLOSSARY.md)、設計判断は [docs/adr/](adr/) に従う。この文書はプロダクトとしての要件だけをまとめたもので、判断の理由は各 ADR を参照すること。

## 目的

Windows / macOS のホスト（主対象は Windows）上にある RPGツクールMV/MZ のゲームを登録し、同じ LAN 内のプレイ端末（ホスト自身、Mac、iPad、スマホなど）のブラウザから、いつでもプレイできるようにする。利用者は本人だけで、ツールが扱うゲームデータは第三者に配布しない。

## スコープ

| 対象 | 内容 | 参照 |
|---|---|---|
| 対応エンジン | RPGツクールMV/MZ のみ | [0002](adr/0002-scope-rpgmaker-mv-mz-only.md) |
| ゲームの扱い | ランチャー型。ゲームフォルダは読み取り専用で、互換パッチは配信時に差し込む | [0001](adr/0001-launcher-not-converter.md) |
| 登録 | ゲーム置き場への自動登録と、ホスト上でのパス指定。受け付けるのは展開済みのフォルダのみ | [0004](adr/0004-registration-host-only-folders-only.md) |
| セーブデータ | ホストに保存し、全プレイ端末で共有する | [0003](adr/0003-save-data-on-host.md) |
| 互換パッチ | 共通パッチと個別パッチの2層 | [0006](adr/0006-two-layer-compat-patch.md) |
| ゲームの識別 | ゲーム ID と指紋 | [0008](adr/0008-game-identity.md) |
| アクセス | LAN に公開し、PIN で制限する（ループバックは PIN 不要） | [0005](adr/0005-lan-access-with-pin.md) |
| データの置き場所 | Windows: `%LOCALAPPDATA%\PlayHost\`、macOS: `~/Library/Application Support/PlayHost/`。ゲーム置き場の初期値は `~/Games/RPGMaker/` | [0010](adr/0010-data-directory-and-drop-folder.md) |
| ホストの見つけ方 | `<ホスト名>.local`（Windows 10/11 mDNS / macOS Bonjour）の URL を QR コードで案内する | [0011](adr/0011-host-discovery-bonjour-qr.md) |
| 実装 | TypeScript + Bun + Hono | [0012](adr/0012-typescript-bun-hono.md) |
| Web UI | React + Tailwind + shadcn/ui の SPA、Feature-Sliced Design | [0013](adr/0013-web-ui-react-shadcn-fsd.md) |
| モノレポとホストの構成 | Bun ワークスペースで host / web / compat / contract。ホストはドメインごとのモジュール | [0014](adr/0014-monorepo-and-host-modules.md) |
| 共通パッチの構成 | 関心ごと（storage / nwjs / overlay）に分け、MV/MZ の差分は中で吸収 | [0015](adr/0015-compat-patch-structure.md) |
| 設計の強制 | AEL（`https://ael.sh/`、`.ael/` + `ael check --strict`）と補完チェックを CI で必ず通す | [0009](adr/0009-ael-architecture-enforcement.md) |

## スコープ外

- MV/MZ 以外のエンジン
- zip や exe に固められたゲームの展開
- プレイ端末からのアップロードや登録
- インターネットへの公開
- オフラインでのプレイ、端末側へのセーブ

## 起動

- 最初は CLI で手動で起動する（例：`playhost serve`）。
- ログイン時に自動で起動する設定（Windows: タスクスケジューラ、macOS: launchd）の登録・解除を CLI のコマンド（`playhost autostart install` / `uninstall`）で行える。

## ライブラリの画面

各ゲームについて、次の情報を表示する。

- タイトル（`System.json` から取る）
- サムネイル（タイトル画面の画像。暗号化されている場合はホスト側で復号する）
- 最後に遊んだ日時
- 行方不明の状態

ホスト自身からアクセスした場合にだけ、次のものも表示する。

- プレイ端末用の QR コードと URL
- パスを指定して登録する操作

今後足す候補：プレイ時間、作者名。

ライブラリはホーム画面に追加できる PWA とする（マニフェストのみ。オフライン対応はしない）。ゲームは iframe に入れず `/games/<ゲーム ID>/` にトップレベルで配信する。

## 検証

- CI：AEL（`ael check --strict` / `ael diff --fail-on-breaking`）、補完チェック（`scripts/checks/`）、ユニットテスト、MV のテスト用ゲームを使った E2E。
- 手動：アプリがおおむね完成した段階で、利用者が持っている実際の MV/MZ のゲームで確認する。MZ 固有の挙動もここで確認する。
