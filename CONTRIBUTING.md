# 開発ガイド（CONTRIBUTING）

PlayHost の開発手順と運用ルールをまとめる。用語は [GLOSSARY.md](GLOSSARY.md)、設計判断は [docs/adr/](docs/adr/) に従う。

## Git 戦略（GitHub Flow）

Git の運用は [ADR-0016](docs/adr/0016-github-flow.md) に従い **GitHub Flow** を採用する。

- 恒久ブランチは `main` のみとし、常に AEL（`ael check --strict`）と補完チェック・テストが通る状態を保つ。
- `main` への直接 push は行わず、すべての変更は Pull Request 経由でマージする。

### 作業手順

1. `main` を最新にし、トピックブランチを作成する（原則 1 Issue = 1 Pull Request）。
   - ブランチ名の目安：`feat/<issue番号>-<短い名前>`、`fix/<issue番号>-<短い名前>`、`docs/<短い名前>` など
2. 変更を実装し、ローカルで `bun run check:all`（`ael check --strict`・補完チェック・ユニットテスト・E2E）を実行して通過を確認する。
3. `main` 向けの Pull Request を作成し、対象の Issue を紐づける（例：`Closes #1`）。
4. CI（`ael` と `test`）がすべて通過したことを確認して `main` へマージする。
5. マージ完了後、不要になったトピックブランチを削除する。

## 設計・用語のルール

- **用語の統一**：コード、ドキュメント、Issue、PR の記述は [GLOSSARY.md](GLOSSARY.md) の用語に従う。
- **ADR 先行**：[docs/adr/](docs/adr/) に反する実装が必要になった場合は、実装より先に ADR を追加または更新する。
- **AEL（`https://ael.sh/`）の遵守**：[ADR-0009](docs/adr/0009-ael-architecture-enforcement.md) に従い、ADR のルールに対応する `.ael/` 仕様・`ael.pins` および `scripts/checks/` の検査を維持する。
