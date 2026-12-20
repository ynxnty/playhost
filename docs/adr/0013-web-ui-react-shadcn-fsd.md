---
status: accepted
date: 2026-12-20
---

# Web UI は React + Tailwind CSS + shadcn/ui の SPA とし、Feature-Sliced Design で構成する

ライブラリの画面とホスト専用の画面は、React の SPA として作る。スタイルは Tailwind CSS、部品は shadcn/ui に統一する。コードの構成には Feature-Sliced Design（FSD）を採用する。ホスト（Hono）は JSON の API とビルド済みの SPA を配信し、フロントは Hono RPC のクライアントで API の型を受け取る。

## 背景

画面の数は少ないものの、PIN の入力、ゲームの一覧、登録、設定、個別パッチの管理と種類が多い。見た目と操作に統一感を持たせることを優先する。今後機能が増えても保守できるよう、ディレクトリ構成と依存の向きについてのルールを最初から決めておく。

## 検討した選択肢

- **サーバー側で HTML を組み立てる（Hono JSX）**：クライアントのビルドが不要で、表示も軽い。しかし shadcn/ui は React の部品なので使えず、UI の統一感を自分で作り込む必要がある。却下。
- **Pico.css や手書きの CSS**：軽量だが、部品の作り込みや統一は自分たちで担うことになる。却下。
- **React + Tailwind + shadcn/ui（採用）**。

### コードの構成
- **種類ごとに分ける（components/、hooks/、utils/）**：小さいうちは簡単だが、機能が増えると依存の向きが崩れる。崩れても機械的に検出できない。却下。
- **Feature-Sliced Design（採用）**：レイヤーの上下関係と、スライスの公開 API という明確な依存ルールがあるので、AEL で機械的に検査できる（[0009](0009-ael-architecture-enforcement.md)）。

## FSD の適用範囲

- 対象は Web UI のパッケージだけ。ホスト（Hono）と互換パッチには FSD を適用しない。これらの構成は別に決める。
- レイヤーは `app` → `pages` → `widgets` → `features` → `entities` → `shared` の順とし、上のレイヤーから下のレイヤーへの import だけを許す。
- 同じレイヤーのスライス同士の import は禁止する。
- スライスを外から参照するときは、その公開 API（`index.ts`）を通す。
- shadcn/ui の部品は、FSD の `shared/ui` に置く。

## 結果

- shadcn/ui の CLI が生成するパス（`components/ui` など）を、FSD の `shared/ui` に向け直す設定が必要になる。
- ゲームの画面（MV/MZ の本体）は SPA の外で、`/games/<ゲーム ID>/` にトップレベルとして配信する。ゲームに重ねる「ライブラリへ戻る」などの表示は互換パッチとして作るため、React も shadcn/ui も使わない。
  - 却下した案：SPA の中に iframe でゲームを埋め込む（iOS での音声の再生開始、全画面表示、キーボードのフォーカスでつまずく原因が増えるため）。
- **ルーティング**：TanStack Router を、**コードでルートを定義する方式**で使う。ルートの定義は `app/router` に置き、各画面の部品は `pages` レイヤーから読み込む。
  - 却下した案：ファイルの配置でルートを決める方式（`routes/` ディレクトリが FSD の `pages` と役割がぶつかり、Steiger の例外が必要になる）、React Router（ゲーム ID を含む URL の型付けが弱い）。
- **ビルド**：Vite を使い、実行は Bun の上で行う。shadcn/ui、TanStack Router、Tailwind v4 は、いずれも Vite を前提に公式の手順が書かれているため。ビルドした成果物はホストの単一の実行ファイルに埋め込む。
  - 却下した案：Bun のバンドラー（公式の手順から外れ、セットアップ時に調べることが増える）。
- **共有パッケージの名前**：ホスト・Web UI・互換パッチの3者で共有する API の型と個別パッチのスキーマは、モノレポの `packages/contract` に置く。`shared` という名前は FSD のレイヤーのためだけに使う。
- **PWA**：マニフェストを置くだけの最小構成にし、ホーム画面に追加すると全画面で開けるようにする。Service Worker とオフライン用のキャッシュは入れない（[0003](0003-save-data-on-host.md) により、ホストに接続できることが前提のため）。

## 検査可能なルール（AEL 化の候補）

- R0013-1：Web UI のパッケージは FSD のレイヤーの規則に違反しない（Steiger と dependency-cruiser で検査する）。
- R0013-2：スライスの内部ファイルを、そのスライスの外から直接 import しない（公開 API を通す）。
- R0013-3：shadcn/ui の部品は `shared/ui` の中にだけ存在する。
- R0013-4：互換パッチのコードは、React、shadcn/ui、Tailwind のいずれにも依存しない。
- R0013-5：Web UI のコードは、ホストの内部モジュールを import しない。ホストとの境界は、Hono RPC の型と `packages/contract` だけを通じて越える。
- R0013-6：ルートの定義は `app` レイヤーの中にだけ存在する。TanStack Router のファイル配置によるルート生成（`routeTree.gen.ts` など）は使わない。
- R0013-7：Web UI は Service Worker を登録しない。
- R0013-8：Web UI のコードに `<iframe>` は現れない。
