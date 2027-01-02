<p align="center">
  <img src="https://github.com/user-attachments/assets/b1c38cab-9afc-4bd9-ab0e-147261016622" alt="SaveSlot — 履歴は外へ広がり、変更は監査可能に保たれる。2つの時間軸が根拠に紐づき、すべての事実を原典まで遡れる。" width="100%">
</p>

# SaveSlot

[English](../../README.md) · [简体中文](README.zh-CN.md) · **日本語** · [한국어](README.ko.md) · [Español](README.es.md) · [Deutsch](README.de.md) · [Français](README.fr.md)

[![ci](https://github.com/fluxvita/saveslot/actions/workflows/ci.yml/badge.svg)](https://github.com/fluxvita/saveslot/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@fluxvita/saveslot)](https://www.npmjs.com/package/@fluxvita/saveslot)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](../../LICENSE)
[![node](https://img.shields.io/node/v/@fluxvita/saveslot)](https://www.npmjs.com/package/@fluxvita/saveslot)
[![SaveSlot hosted MCP connector on Glama](https://glama.ai/mcp/connectors/ai.saveslot/saveslot/badges/score.svg)](https://glama.ai/mcp/connectors/ai.saveslot/saveslot)
[![SaveSlot MCP server on Glama](https://glama.ai/mcp/servers/FluxVita/saveslot/badges/score.svg)](https://glama.ai/mcp/servers/FluxVita/saveslot)

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-fluxvita-saveslot-3bbd89fd/badge.svg)](https://www.tensorblock.co/mcp/servers/github-fluxvita-saveslot-3bbd89fd)

<p>
  <a href="https://app.saveslot.ai"><img src="https://img.shields.io/badge/SaveSlot_Cloud-Try_Hosted-111111?style=for-the-badge" alt="SaveSlot Cloud を試す"></a>
  <a href="https://cursor.com/en/install-mcp?name=saveslot&config=eyJ1cmwiOiJodHRwczovL2FwaS5zYXZlc2xvdC5haS9tY3AifQ=="><img src="https://cursor.com/deeplink/mcp-install-dark.svg" alt="Cursor に saveslot MCP を追加" height="28"></a>
  <a href="https://insiders.vscode.dev/redirect/mcp/install?name=saveslot&config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fapi.saveslot.ai%2Fmcp%22%7D"><img src="https://img.shields.io/badge/VS_Code-Install_MCP-0098FF?style=for-the-badge&logo=visualstudiocode&logoColor=white" alt="VS Code に saveslot MCP をインストール"></a>
</p>

**あなたの AI エージェントが共有するオープンソース・データベース — Git のような履歴と取り消し付き**

ChatGPT、Claude など普段の AI ツールに話しかけるだけで、顧客管理、注文追跡、経費記録などをこなせます。

![1つ目のエージェントが SaveSlot に登録済みの重複注文を検知して確認を求め、2つ目のエージェントが同じ注文を在庫テーブルと結合して残数を算出している画面](../assets/readme-dual-agent-demo.png)

*左：Mia Wang の注文を再登録するよう指示された Agent A が `shop_order_book.orders` を照会し、既存レコードを検知して重複書き込み前に確認を求めている。右：Agent B（Codex）が同じ SaveSlot データベースから Mia Wang の注文を読み取り、在庫テーブルと結合して残在庫（`30 − 3 = 27` 袋）を算出している。*

## なぜ SaveSlot なのか

- **曖昧な推測ではなく、厳密な SQL。** エージェントが自然言語を構造化書き込みへ変換し、SaveSlot がコア経路でモデルを呼ばずに決定論的に検証・保存・SQL 照会を行います。
- **すべてのエージェントで共有。** ローカルファーストのデータベース（ローカルは組み込み PGlite、サーバーモードは PostgreSQL）を Claude Code、Codex、Cursor、Claude Desktop、VS Code、スクリプト間で共有できます。
- **完全な履歴、原典証拠、明示的な競合処理。** すべての状態は1本の追記専用ログから導出されます。各値は時間軸と元の引用を保持し、競合する更新は黙って置き換えずに確認で一時停止します。プライバシー削除も影響プレビュー・猶予期間・物理消去に対応します。

![3 Agents. 1 Shared Fact. — SaveSlot は承認された書き込みを原典証拠付きの追記ログに記録し、競合する更新を承認ゲートで止め、監査済みの現在テーブルを提供する](https://github.com/user-attachments/assets/6e02323b-d365-4e43-8bc0-29537e1dd0fe)

*SaveSlot は承認されたすべての書き込みを原典証拠付きの追記専用ログに記録し、競合する更新を確認ゲートで一時停止させ、現在テーブルには確定済みの状態だけを反映します。*

### 二軸時間履歴（Bitemporal）

![Normal DB vs. Bitemporal — SaveSlot は遡及訂正を新しい層として追記して過去履歴を保持するため、過去時点の照会で訂正後の事実と当時の認識を両方取得できる](https://github.com/user-attachments/assets/2bf9364e-c547-4dba-9683-8e57ff6f19f4)

*遡及訂正は既存の履歴を上書きせず新しい層として追記されます。Apr 3 を照会すると、訂正後の事実（`$500`）と Apr 3 時点でのシステム認識（`$350`）の両方を取得できます。*

## クイックスタート

### 方法 1 · ローカルファースト CLI（組み込み PGlite）

> **動作要件：** macOS または glibc ベースの Linux（Alpine などの musl 系は未対応）、Node `>=24.22.1 <25` または `>=26.12.1`。サーバーモード、他ホスト設定、ヘッドレススクリプト、ソースからのビルドは [`docs/guide/11-deployment.md`](../guide/11-deployment.md) と [`docs/spec/06-cli.md`](../spec/06-cli.md) §3（Linux の `npm install -g` で起きる `EACCES` 対処も含む）を参照してください。

```sh
npm install -g @fluxvita/saveslot
saveslot setup      # running テンプレートを選択し、Claude Code や Codex などのローカルエージェントを自動接続
```

完了後、エージェントに話しかけてみます。

> 今朝 5 km を 28 分で走った。かなり楽だった。

ツール実行の確認が出たら許可してください。発言内容が元の引用（証拠）付きで構造化レコードとして保存され、接続済みのどのエージェントからも参照でき、`saveslot record read health.runs` でも直接確認できます。ある行の元の発言は `saveslot history show health.runs <行 ID> --sources` で表示できます。

### 方法 2 · SaveSlot Cloud（ホスト型サーバーモード）

[app.saveslot.ai](https://app.saveslot.ai) にサインインし、OAuth でエージェントを以下のリモート MCP エンドポイントに接続します。

```text
https://api.saveslot.ai/mcp
```

CLI が入っている場合は、`saveslot setup --profile cloud`（Claude Code / Codex）または `saveslot connect <host> --profile cloud`（Cursor / Claude Desktop / VS Code）を実行します。ChatGPT や Claude Web などホスト型接続のみ対応のクライアントは [saveslot.ai/agent-plugins/](https://saveslot.ai/agent-plugins/) をご覧ください。

### デプロイ形態の比較

| | SaveSlot Cloud | ローカルモード | セルフホスト |
|---|---|---|---|
| **ストレージ** | ホスト型 PostgreSQL | ローカルの組み込み PGlite（Unix ソケット） | 自社サーバー + PostgreSQL |
| **エージェント接続** | リモート MCP（OAuth）と HTTP | ローカル MCP（`saveslot mcp`・stdio）とローカル HTTP | リモート MCP（OAuth またはトークン）と HTTPS HTTP |
| **ドキュメント** | [saveslot.ai/agent-plugins/](https://saveslot.ai/agent-plugins/) | [`docs/guide/11-deployment.md`](../guide/11-deployment.md) | [`docs/guide/13-self-hosting.md`](../guide/13-self-hosting.md) |

## すぐ使える公式 Agent Skills

SaveSlot は既製のスキーマとワークフローを備えたオープンソースの [Agent Skills](../../packages/skills/README.md)（`@fluxvita/saveslot-skills`）を同梱しています。

[![saveslot.ai の公式 Agent Skills プレビュー — Bills & Subscriptions、Health Log、Shop Order Book、Creator Hub、Project Keeper、Founder Relationship CRM](https://github.com/user-attachments/assets/688ac939-a069-41dd-bf2c-4088a57c304a)](https://saveslot.ai/skills/)

| カテゴリ | 公式 Skills |
|---|---|
| **個人・家庭** | `bills-subscriptions` · `job-search` · `school-family` · `fitness-log` · `baby-care` |
| **個人事業・クリエイター** | `shop-orders` · `handmade-shop` · `resale-profit` · `solo-business-crm` · `creator-partnerships` · `content-studio` |
| **仕事・リサーチ** | `project-keeper` · `founder-relationship-crm` · `hiring-tracker` · `competitor-tracker` · `industry-tracker` · `research-hub` |

シナリオ一覧は [saveslot.ai](https://saveslot.ai) または [`packages/skills/README.md`](../../packages/skills/README.md) をご覧ください。

## アーキテクチャ概要

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../assets/readme-architecture-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="../assets/readme-architecture-light.svg">
  <img alt="saveslot architecture overview: AI agents, connectors, and CLI connect to the deterministic saveslot kernel (write gatekeeper, append-only log, restricted SQL and derived engine), backed by PGlite or PostgreSQL, live Artifacts, and portable log export" src="../assets/readme-architecture-light.svg" width="100%">
</picture>

- **単一の追記専用ログが唯一の真実。** すべての書き込みに原典の引用・業務タイムライン・主体を記録し、現在テーブル・履歴・派生集計はログから決定論的に再構築されます。
- **既定で安全なマルチエージェント並行書き込み。** 重ならない変更は自動マージされ、競合や影響の大きい更新は黙って上書きせず永続キューと確認ゲートで一時停止します。
- **決定論的 SQL、カーネル内はモデル呼び出しゼロ。** ホワイトリスト SQL コンパイラが型と物理単位を検証し、同一トランザクションで派生テーブルを更新、バージョン付きスキーマ進化とライブ読み取り専用ビュー（Artifacts）を支えます。
- **検証可能なプライバシー消去をローカルでもサーバーでも同じエンジンで。** 不変イベントヘッダで監査チェーンを保ちながら機密コンテンツブロックを物理消去・リプレイでき、ローカルでは組み込み PGlite、サーバーモードでは PostgreSQL で動作します。

レイヤー構造、カーネル不変条件（K1–K14）、ストレージ構成の詳細は [`docs/spec/02-architecture.md`](../spec/02-architecture.md) を参照してください。

## RAG や `MEMORY.md` との使い分け

SaveSlot はベクトル記憶やテキストメモを置き換えるのではなく補完します。曖昧な想起には RAG を使い、正確な集計・エージェント間共有・監査可能性が要る構造化事実には SaveSlot を使います。

| | 得意分野 | 正確な集計と SQL | エージェント間共有 | 履歴と原典証拠 |
|---|---|---|---|---|
| ベクトル記憶 / RAG | 曖昧な意味検索 | 不可 | 実装依存 | 通常なし |
| `MEMORY.md` / テキストメモ | 軽い好みやメモ | 不可 | 手動同期 | なし |
| 従来型データベース | アプリ専有の現在値 | 可 | 単一アプリに固定 | 標準ではなし |
| **SaveSlot** | **構造化された事実と時系列** | **可** | **可（MCP + HTTP）** | **全書き込みに標準装備** |

## 対応ホスト

| ホスト | 追加方法 |
|---|---|
| Claude Code | `saveslot setup` で自動追加 |
| Codex | `saveslot setup` で自動追加 |
| Cursor | `saveslot connect cursor` で貼り付け用設定を出力 |
| Claude Desktop | `saveslot connect claude-desktop` で貼り付け用設定を出力 |
| VS Code (GitHub Copilot Chat, Agent mode) | `saveslot connect vscode` で実行コマンドを出力（`code --add-mcp …`） |

ChatGPT や Claude Web などホスト型デプロイ専用クライアントについては [saveslot.ai/agent-plugins/](https://saveslot.ai/agent-plugins/) を参照してください。

ローカルでは `saveslot mcp`（stdio）で接続します。サーバーモードではリモート MCP（OAuth、または Cursor 向けに `saveslot connect http` で発行したトークン。[`06-cli.md`](../spec/06-cli.md) §3.2 参照）で接続します。スクリプトやコネクタは HTTP、人は `saveslot` CLI を使います。

## ステータス

SaveSlot は 1.0 未満のため、マイナーバージョン間でインターフェースが変わる場合があります。ローカルモードおよびホスト型／セルフホスト型サーバーモードで動作します。最新バージョンと内容は[最新リリース](https://github.com/fluxvita/saveslot/releases/latest)をご確認ください。

## ドキュメント

ガイドと仕様書は英語（`docs/`）と中国語（`docs/zh-CN/`）で同期維持されています（一覧：[`docs/README.md`](../README.md)）。ガイドと仕様に差異がある場合は仕様が正となります。

- **初めての方：** [`docs/guide/`](../guide/README.md) — 背景、エンドツーエンド例、概念、アーキテクチャ。
- **エージェント / アプリ連携：** [連携ガイド](../integration/README.md)。
- **厳密なルールと契約：** [`docs/spec/`](../spec/README.md)。
- **実行可能なサンプル：** [`examples/`](../../examples/) — 請求書突合と二段階外部アクションのローカル MCP ワークフロー例。

## サポートとコントリビューション

- **質問：** [Discussions](https://github.com/fluxvita/saveslot/discussions) · **バグ報告・タスク：** [Issues](https://github.com/fluxvita/saveslot/issues)（[`SUPPORT.md`](../../.github/SUPPORT.md) 参照）
- **セキュリティ：** [`SECURITY.md`](../../.github/SECURITY.md) に従い非公開で報告してください
- **コントリビューション：** [`CONTRIBUTING.md`](../../CONTRIBUTING.md) · **ガバナンス：** [`GOVERNANCE.md`](../project/GOVERNANCE.md) · **行動規範：** [`CODE_OF_CONDUCT.md`](../../.github/CODE_OF_CONDUCT.md)

## 開発

環境構築、チェック実行、ローカルテストは[開発ガイド](../development.md)から始めてください。コードベース構成は[ガイド第 12 章](../guide/12-contributing.md)と [`02-architecture.md`](../spec/02-architecture.md) にあります。エージェントは [`AGENTS.md`](../../AGENTS.md) に従ってください。

## ライセンス

コードおよびドキュメントは [Apache-2.0](../../LICENSE) ライセンスです。名称とロゴの利用については [`TRADEMARKS.md`](../project/TRADEMARKS.md) をご確認ください。
