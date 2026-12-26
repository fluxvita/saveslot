<p align="center">
  <img src="https://github.com/user-attachments/assets/b1c38cab-9afc-4bd9-ab0e-147261016622" alt="SaveSlot — 이력은 바깥으로 자라며 변경은 감사 가능하게 남습니다. 두 개의 시간축이 원본 근거에 고정되고, 모든 사실은 출처까지 추적됩니다." width="100%">
</p>

# SaveSlot

[English](../../README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · **한국어** · [Español](README.es.md) · [Deutsch](README.de.md) · [Français](README.fr.md)

[![ci](https://github.com/fluxvita/saveslot/actions/workflows/ci.yml/badge.svg)](https://github.com/fluxvita/saveslot/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@fluxvita/saveslot)](https://www.npmjs.com/package/@fluxvita/saveslot)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](../../LICENSE)
[![node](https://img.shields.io/node/v/@fluxvita/saveslot)](https://www.npmjs.com/package/@fluxvita/saveslot)
[![SaveSlot hosted MCP connector on Glama](https://glama.ai/mcp/connectors/ai.saveslot/saveslot/badges/score.svg)](https://glama.ai/mcp/connectors/ai.saveslot/saveslot)
[![SaveSlot MCP server on Glama](https://glama.ai/mcp/servers/FluxVita/saveslot/badges/score.svg)](https://glama.ai/mcp/servers/FluxVita/saveslot)

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-fluxvita-saveslot-3bbd89fd/badge.svg)](https://www.tensorblock.co/mcp/servers/github-fluxvita-saveslot-3bbd89fd)

<p>
  <a href="https://app.saveslot.ai"><img src="https://img.shields.io/badge/SaveSlot_Cloud-Try_Hosted-111111?style=for-the-badge" alt="SaveSlot Cloud 시작하기"></a>
  <a href="https://cursor.com/en/install-mcp?name=saveslot&config=eyJ1cmwiOiJodHRwczovL2FwaS5zYXZlc2xvdC5haS9tY3AifQ=="><img src="https://cursor.com/deeplink/mcp-install-dark.svg" alt="Cursor에 saveslot MCP 추가" height="28"></a>
  <a href="https://insiders.vscode.dev/redirect/mcp/install?name=saveslot&config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fapi.saveslot.ai%2Fmcp%22%7D"><img src="https://img.shields.io/badge/VS_Code-Install_MCP-0098FF?style=for-the-badge&logo=visualstudiocode&logoColor=white" alt="VS Code에 saveslot MCP 설치"></a>
</p>

**당신의 AI 에이전트들이 함께 쓰는 오픈소스 데이터베이스 — Git 같은 이력과 실행 취소까지**

ChatGPT, Claude 등 즐겨 쓰는 AI 도구와 대화하는 것만으로 고객 관리, 주문 추적, 지출 기록 등을 처리하세요.

![첫 번째 에이전트가 SaveSlot에 이미 저장된 중복 주문을 감지해 확인을 요청하고, 두 번째 에이전트가 같은 주문을 재고 테이블과 조인해 남은 수량을 계산하는 화면](../assets/readme-dual-agent-demo.png)

*왼쪽: Mia Wang의 주문을 다시 기록하라는 요청에 Agent A가 `shop_order_book.orders`를 조회해 기존 행을 찾아내고, 중복 저장 전 사용자 확인을 요청합니다. 오른쪽: Agent B(Codex)가 동일한 SaveSlot 데이터베이스에서 해당 주문을 조회하고 재고 테이블과 조인해 잔여 수량(`30 − 3 = 27`봉지)을 계산합니다.*

## 왜 SaveSlot인가

- **모호한 추측이 아닌 정확한 SQL.** 에이전트가 자연어를 구조화된 쓰기로 바꾸면, SaveSlot은 핵심 경로에서 모델을 호출하지 않고 결정론적으로 검증·저장·SQL 조회를 실행합니다.
- **모든 에이전트가 공유.** 로컬 우선 데이터베이스(로컬은 내장 PGlite, 서버 모드는 PostgreSQL)를 Claude Code, Codex, Cursor, Claude Desktop, VS Code 및 스크립트와 함께 공유합니다.
- **완전한 이력, 원본 증거, 명시적 충돌 처리.** 모든 상태는 하나의 Append-only 로그에서 파생됩니다. 각 값은 타임라인과 원문 인용을 유지하고, 충돌하는 업데이트는 조용히 덮어쓰지 않고 확인 대기 상태로 멈추며, 프라이버시 삭제는 미리보기·유예 기간·물리적 파기를 지원합니다.

![3 Agents. 1 Shared Fact. — SaveSlot은 승인된 쓰기를 원본 증거와 함께 Append-only 로그에 기록하고, 충돌하는 변경을 승인 게이트에서 멈추며, 감사된 현재 테이블을 제공합니다](https://github.com/user-attachments/assets/6e02323b-d365-4e43-8bc0-29537e1dd0fe)

*SaveSlot은 승인된 모든 쓰기를 원본 증거와 함께 Append-only 로그에 기록하고, 충돌하는 업데이트를 확인 게이트에서 멈춘 뒤, 현재 테이블에는 확정된 상태만 반영합니다.*

### 이중 시간축 이력 (Bitemporal)

![Normal DB vs. Bitemporal — SaveSlot은 소급 수정을 새 레이어로 추가하고 이전 이력을 보존해 과거 시점의 수정된 사실과 당시 인지 상태를 모두 조회합니다](https://github.com/user-attachments/assets/2bf9364e-c547-4dba-9683-8e57ff6f19f4)

*소급 정정은 기존 상태를 지우지 않고 새 레이어로 추가됩니다. Apr 3 시점을 조회하면 수정된 사실(`$500`)과 Apr 3 당시 시스템이 알고 있던 값(`$350`)을 함께 확인할 수 있습니다.*

## 빠른 시작

### 방법 1 · 로컬 우선 CLI (내장 PGlite)

> **요구 사항:** macOS 또는 glibc 기반 Linux(Alpine 등 musl 배포판 미지원), Node `>=24.22.1 <25` 또는 `>=26.12.1`. 서버 모드, 기타 호스트, 헤드리스 스크립트, 소스 설치는 [`docs/guide/11-deployment.md`](../guide/11-deployment.md) 및 [`docs/spec/06-cli.md`](../spec/06-cli.md) §3(Linux에서 `npm install -g` 시 `EACCES` 해결 포함)을 참고하세요.

```sh
npm install -g @fluxvita/saveslot
saveslot setup      # running 템플릿을 선택하고 Claude Code, Codex 등 로컬 에이전트를 자동 연결
```

설치 후 에이전트에게 말해 보세요.

> 오늘 아침 5km를 28분에 뛰었어. 꽤 가벼웠음.

도구 사용 권한을 허용하면 원문이 증거로 첨부된 구조화 행이 저장됩니다. 연결된 어떤 에이전트에게 물어도 답할 수 있고, `saveslot record read health.runs`로 직접 조회할 수도 있습니다. 어떤 행의 근거가 된 원문은 `saveslot history show health.runs <행 ID> --sources`로 볼 수 있습니다.

### 방법 2 · SaveSlot Cloud (호스팅 서버 모드)

[app.saveslot.ai](https://app.saveslot.ai)에 로그인한 뒤 OAuth로 아래 원격 MCP 엔드포인트에 연결하세요.

```text
https://api.saveslot.ai/mcp
```

CLI가 설치되어 있다면 `saveslot setup --profile cloud`(Claude Code, Codex) 또는 `saveslot connect <host> --profile cloud`(Cursor, Claude Desktop, VS Code)를 실행합니다. ChatGPT, Claude 웹 등 호스팅 배포 전용 호스트는 [saveslot.ai/agent-plugins/](https://saveslot.ai/agent-plugins/)를 참고하세요.

### 배포 방식 비교

| | SaveSlot Cloud | 로컬 모드 | 셀프 호스팅 서버 |
|---|---|---|---|
| **스토리지** | 호스팅 PostgreSQL | 이 기기의 내장 PGlite (Unix 소켓) | 직접 운영하는 서버 + PostgreSQL |
| **에이전트 연결** | 원격 MCP (OAuth) 및 HTTP | 로컬 MCP (`saveslot mcp`, stdio) 및 로컬 HTTP | 원격 MCP (OAuth 또는 토큰) 및 HTTPS HTTP |
| **문서** | [saveslot.ai/agent-plugins/](https://saveslot.ai/agent-plugins/) | [`docs/guide/11-deployment.md`](../guide/11-deployment.md) | [`docs/guide/13-self-hosting.md`](../guide/13-self-hosting.md) |

## 바로 쓰는 공식 Agent Skills

SaveSlot은 바로 활용할 수 있는 스키마와 워크플로를 담은 오픈소스 [Agent Skills](../../packages/skills/README.md)(`@fluxvita/saveslot-skills`)를 함께 제공합니다.

[![saveslot.ai 공식 Agent Skills 미리보기 — Bills & Subscriptions, Health Log, Shop Order Book, Creator Hub, Project Keeper, Founder Relationship CRM](https://github.com/user-attachments/assets/688ac939-a069-41dd-bf2c-4088a57c304a)](https://saveslot.ai/skills/)

| 영역 | 공식 Skills |
|---|---|
| **개인 및 가정** | `bills-subscriptions` · `job-search` · `school-family` · `fitness-log` · `baby-care` |
| **1인 사업 및 크리에이터** | `shop-orders` · `handmade-shop` · `resale-profit` · `solo-business-crm` · `creator-partnerships` · `content-studio` |
| **업무 및 리서치** | `project-keeper` · `founder-relationship-crm` · `hiring-tracker` · `competitor-tracker` · `industry-tracker` · `research-hub` |

전체 시나리오는 [saveslot.ai](https://saveslot.ai) 또는 [`packages/skills/README.md`](../../packages/skills/README.md)에서 확인할 수 있습니다.

## 동작 방식

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../assets/readme-architecture-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="../assets/readme-architecture-light.svg">
  <img alt="saveslot architecture overview: AI agents, connectors, and CLI connect to the deterministic saveslot kernel (write gatekeeper, append-only log, restricted SQL and derived engine), backed by PGlite or PostgreSQL, live Artifacts, and portable log export" src="../assets/readme-architecture-light.svg" width="100%">
</picture>

- **단일 추가 전용 로그가 유일한 진실의 원천.** 모든 쓰기는 원본 인용, 비즈니스 타임라인, 작성 주체를 함께 기록하며 현재 테이블·이력·파생 요약은 이 로그에서 결정론적으로 재구성됩니다.
- **기본으로 안전한 멀티 에이전트 동시성.** 겹치지 않는 변경은 자동 병합되고, 충돌하거나 영향이 큰 변경은 기존 사실을 몰래 덮어쓰지 않고 영구 대기열과 확인 게이트에서 멈춥니다.
- **결정론적 SQL, 커널 내 모델 호출 없음.** 화이트리스트 SQL 컴파일러가 타입과 물리 단위를 검증하고, 같은 트랜잭션에서 파생 테이블을 갱신하며, 버전 관리 스키마 진화와 실시간 읽기 전용 뷰(Artifacts)를 제공합니다.
- **검증 가능한 프라이버시 삭제, 로컬과 서버 동일한 엔진.** 불변 이벤트 헤더로 감사 체인을 유지하면서 민감한 콘텐츠 블록을 물리적으로 삭제·리플레이할 수 있으며, 로컬은 내장 PGlite, 서버 모드는 PostgreSQL에서 동작합니다.

전체 계층 구조, 커널 불변식(K1–K14) 및 저장소 설계는 [`docs/spec/02-architecture.md`](../spec/02-architecture.md)에서 확인할 수 있습니다.

## RAG 및 `MEMORY.md`와의 역할 분담

SaveSlot은 벡터 메모리나 텍스트 메모를 대체하지 않고 보완합니다. 모호한 의미 회상은 RAG에 맡기고, 정확한 계산·에이전트 간 공유·감사 가능성이 필요한 구조화된 사실은 SaveSlot에 저장하세요.

| | 강점 | 정확한 계산 및 SQL | 에이전트 간 공유 | 이력 및 원본 증거 |
|---|---|---|---|---|
| 벡터 메모리 / RAG | 모호한 의미 기반 검색 | 아니요 | 구현에 따라 다름 | 보통 없음 |
| `MEMORY.md` / 일반 파일 | 가벼운 선호도 및 메모 | 아니요 | 수동 동기화 | 없음 |
| 기존 데이터베이스 | 앱 전용 현재 상태 | 예 | 단일 앱에 종속 | 기본 미제공 |
| **SaveSlot** | **구조화된 사실과 타임라인** | **예** | **예 (MCP + HTTP)** | **모든 쓰기에 포함** |

## 지원 호스트

| 호스트 | 추가 방법 |
|---|---|
| Claude Code | `saveslot setup`으로 자동 추가 |
| Codex | `saveslot setup`으로 자동 추가 |
| Cursor | `saveslot connect cursor`로 붙여넣을 설정 출력 |
| Claude Desktop | `saveslot connect claude-desktop`으로 붙여넣을 설정 출력 |
| VS Code (GitHub Copilot Chat, Agent mode) | `saveslot connect vscode`로 실행 명령 출력 (`code --add-mcp …`) |

ChatGPT, Claude 웹 등 호스팅 배포에만 연결하는 호스트는 [saveslot.ai/agent-plugins/](https://saveslot.ai/agent-plugins/)를 참고하세요.

로컬에서는 `saveslot mcp`(stdio)로 연결합니다. 서버 모드에서는 원격 MCP(OAuth, 또는 Cursor용 `saveslot connect http` 발급 토큰, [`06-cli.md`](../spec/06-cli.md) §3.2 참조)로 연결합니다. 스크립트와 커넥터는 HTTP를, 사용자는 `saveslot` CLI를 사용합니다.

## 상태

SaveSlot은 1.0 이전 단계이므로 마이너 버전 간 인터페이스가 변경될 수 있습니다. 로컬 모드와 호스팅/셀프 호스팅 서버 모드를 지원합니다. 최신 버전과 포함 내용은 [최신 릴리스](https://github.com/fluxvita/saveslot/releases/latest)를 확인하세요.

## 문서

가이드와 명세서는 영어(`docs/`)와 중국어(`docs/zh-CN/`) 두 판본으로 동기화되어 유지됩니다([`docs/README.md`](../README.md)). 가이드와 명세가 다르면 명세가 기준입니다.

- **처음 시작하기:** [`docs/guide/`](../guide/README.md) — 문제 배경, 엔드투엔드 예제, 핵심 개념, 아키텍처.
- **에이전트 / 앱 연동:** [연동 가이드](../integration/README.md).
- **전체 규칙과 계약:** [`docs/spec/`](../spec/README.md).
- **실행 가능한 예제:** [`examples/`](../../examples/) — 송장 대조와 2단계 외부 액션을 위한 로컬 MCP 워크플로 예제.

## 도움 받기 및 기여

- **질문:** [Discussions](https://github.com/fluxvita/saveslot/discussions) · **버그 및 작업:** [Issues](https://github.com/fluxvita/saveslot/issues) ([`SUPPORT.md`](../../.github/SUPPORT.md) 참조)
- **보안 제보:** [`SECURITY.md`](../../.github/SECURITY.md)에 따라 비공개로 제보해 주세요
- **기여:** [`CONTRIBUTING.md`](../../CONTRIBUTING.md) · **거버넌스:** [`GOVERNANCE.md`](../project/GOVERNANCE.md) · **행동 강령:** [`CODE_OF_CONDUCT.md`](../../.github/CODE_OF_CONDUCT.md)

## 개발

환경 설정, 검사 실행, 로컬 테스트는 [개발 가이드](../development.md)에서 시작하세요. 코드베이스 구조는 [가이드 12장](../guide/12-contributing.md)과 [`02-architecture.md`](../spec/02-architecture.md)에서 다룹니다. 에이전트는 [`AGENTS.md`](../../AGENTS.md)를 따르세요.

## 라이선스

코드와 문서는 [Apache-2.0](../../LICENSE) 라이선스를 따릅니다. 이름 및 로고 사용은 [`TRADEMARKS.md`](../project/TRADEMARKS.md)를 확인하세요.
