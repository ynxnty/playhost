---
status: accepted
date: 2026-12-20
---

# 共通パッチは関心ごとに分け、MV と MZ の違いはそれぞれの中で吸収する

`compat` パッケージ（共通パッチ）は、関心ごとのモジュールに分ける。MV と MZ の違いは、関心ごとのモジュールの中に置いたエンジン別の小さな差分モジュールで吸収する。

## 構成

```
compat/src/
  storage/     … セーブ先をホストに差し替える（[0003](0003-save-data-on-host.md)）
    mv.ts
    mz.ts
  nwjs/        … Node / NW.js の API（require('fs')、nw.gui、process など）の代わりを用意する
    mv.ts
    mz.ts
  overlay/     … ゲームの画面に「ライブラリへ戻る」などを重ねる
  bootstrap/   … エンジンの種類を受け取り、各関心のパッチを決まった順序で適用する入口
```

- エンジンの種類（MV か MZ か）は、ホストがエンジンを判定した結果として受け取る（[0002](0002-scope-rpgmaker-mv-mz-only.md)）。互換パッチの側でもう一度判定はしない。
- 関心ごとのモジュール同士は依存しない。順序が必要な場合は `bootstrap/` が決める。

## 検討した選択肢

- **エンジンごとに分ける（`mv/`、`mz/` の下に関心ごとのファイルを置く）**：MV と MZ で共通する部分が重複しやすく、「セーブ先の差し替え」全体を見渡しにくい。却下。
- **1つのファイルにまとめる**：最初は速いが、個別パッチとの境界や、関心ごとのテストが書きにくくなる。却下。
- **関心ごとに分け、中でエンジン別に分岐する（採用）**。

## 結果

- 個別パッチ（[0006](0006-two-layer-compat-patch.md)）は `compat` パッケージには含めない。データディレクトリの中に置き、ホストが共通パッチの後に差し込む。
- `nwjs/` の共通パッチで扱う範囲と、個別パッチに回す範囲は以下で切り分ける。
  - **共通パッチで扱う範囲**：`fs` / `node:fs`（ゲームフォルダ `/game/*` 配下の読み取りは `/games/:gameId/*` へ読み取り専用で橋渡しし、書き込み・ディレクトリ操作はページ単位の揮発性メモリ仮想 FS のみで行う。ゲームフォルダとブラウザストレージには一切書き込まない。MZ では `fs.promises` / `fs/promises` を追加する）、`path` / `node:path`（純 JS の POSIX パス操作）、`os` / `node:os`（最小ブラウザ代替実装）、`nw` グローバルおよび `nw.gui`（`App` / `Window` / `Menu` / `MenuItem` / `Shell` / `Clipboard` / `Screen` の無害スタブ）、`process` グローバル（`platform: "browser"`、`mainModule.filename: "/game/index.html"`、`cwd()`、`argv`、`env`、`versions`、`exit()`、`nextTick()`）。
  - **個別パッチに回す範囲**：`child_process`、`net`、`http`、`https`、`dgram`、`tls`、`crypto`、`zlib`、`worker_threads`、ネイティブ `.node` アドオン（共通パッチの `require()` は明確なエラーを投げる）、ゲームフォルダ実体の一覧取得（ホスト側一覧 API は持たないため `readdir` はメモリ仮想 FS の内容のみ返す）、ゲームフォルダ外（`/game` 外）のホスト FS アクセス（読み取りは `false` / `ENOENT`、書き込みは `EACCES`）、コールバック形式の非同期 `fs.*`。
- `overlay/` の具体的な振る舞いは以下とする。
  - **実装方式**：React / shadcn/ui / Tailwind CSS を使わず、純粋な DOM と Shadow DOM（`mode: "open"`、非対応環境では通常コンテナにフォールバック）で構成し、ゲーム側の CSS と互いに干渉させない。
  - **配置と見た目**：画面右上に `env(safe-area-inset-top)` / `env(safe-area-inset-right)` を考慮した半透明の小さなメニュートグルボタン（44×44 CSS px 以上のタップ領域、`position: fixed`、`z-index: 2147483647`）を常時控えめに表示する。外側のルート要素は `pointer-events: none` とし、操作要素（トグルボタンと展開パネル）のみ `pointer-events: auto` とする。
  - **2段階の操作**：トグルボタンのタップで「ライブラリへ戻る」と「閉じる」を持つ小さなパネルを展開する（プレイ端末での誤タップ離脱を防ぐため 1 タップ即遷移にしない）。「ライブラリへ戻る」でトップレベル遷移（`/`）し、「閉じる」または再タップでパネルを閉じてフォーカスを解除（`blur()`）する。
  - **入力非干渉**：`window` / `document` にキー入力やタッチ・ポインタ・マウス入力のリスナーを一切登録しない（初期マウント用の `{ once: true }` の `DOMContentLoaded` のみ許可）。オーバーレイの操作要素上で発生したマウス・タッチ・ポインタ・ホイール・キーイベントのみ `stopPropagation()` で止め、`touchstart` 等に `preventDefault()` は呼ばない（RPG ツクール MV/MZ の `TouchInput` が `document` 上で `touchstart` を処理してゲーム側タップを誤発火したり iPad Safari の `click` を抑止したりするのを防ぐ）。
  - **冪等性**：同一ドキュメントへの重複マウントを防ぐ。

## 検査可能なルール（AEL 化の候補）

- R0015-1：`compat/src` の関心ごとのモジュール（`storage`、`nwjs`、`overlay` など）は互いに import しない。束ねるのは `bootstrap/` だけである。
- R0015-2：`compat/src` の中には、エンジンを判定する処理（コアスクリプトの有無を調べる、`Utils.RPGMAKER_NAME` を見て分岐する、など）がない。エンジンの種類は外から受け取る。
- R0015-3：`mv.ts` から `mz.ts` へ、または逆方向への import はない。
