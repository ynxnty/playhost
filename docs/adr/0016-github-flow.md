---
status: accepted
date: 2026-12-20
---

# Git の運用は GitHub Flow を採用する

ブランチ戦略は GitHub Flow を採用する。恒久ブランチは `main` のみとし、すべての変更は `main` から切ったトピックブランチで作業して Pull Request を経由してマージする。

## 背景

このプロジェクトは個人開発であり、Issue 単位で段階的に実装を進める構成である。長期のリリースブランチや統合ブランチを維持する必要はない。また、[0009](0009-ael-architecture-enforcement.md) により、すべての変更に対して Pull Request 単位で AEL（`ael check --strict`）と補完チェック・テストを強制する前提になっている。

## 検討した選択肢

- **Git Flow（`main` / `develop` / `release/*`）**：複数人での計画的なリリースに向くが、個人開発ではブランチ管理の手間が大きい。却下。
- **トランクベース（`main` へ直接 push）**：手軽だが、Pull Request 単位で AEL 検査を強制しにくく、変更の区切りも追いにくい。却下。
- **GitHub Flow（採用）**：`main` だけを常に動作する状態に保ち、作業ごとに短いトピックブランチを切って Pull Request でマージする。シンプルで [0009](0009-ael-architecture-enforcement.md) の CI 運用と相性がよい。

## 結果

- 恒久ブランチは `main` のみとし、常に AEL（`ael check --strict`）と補完チェック・テストが通る状態を保つ。
- `main` への直接 push は行わず、すべての変更を Pull Request 経由でマージする（ブランチ保護で強制する）。
- 原則として 1 Issue につき 1 つのトピックブランチを `main` から作成し、マージ後にブランチを削除する。
- 具体的な作業手順やブランチ名の目安は [CONTRIBUTING.md](../../CONTRIBUTING.md) に記載する。

## 検査可能なルール（AEL 化の候補）

- R0016-1：`main` ブランチはブランチ保護により直接 push が禁止され、Pull Request と CI の通過を経由してのみマージできる（リポジトリ設定で確認：手動）。
