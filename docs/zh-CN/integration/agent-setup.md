# 让 Coding Agent 帮你配置 saveslot

[English](../../integration/agent-setup.md) · 简体中文

本手册面向被用户要求协助安装或接入 saveslot 的 Coding Agent，覆盖 **SaveSlot Cloud**（云端托管服务器模式）与 **本机模式**（本机嵌入式 PGlite）。

规格：[`../spec/06-cli.md`](../spec/06-cli.md) §2（「不做什么」）、§3（「上手流程」）、§4（「命令清单」）与 §8（「安全」）；部署概览见 [`../guide/11-deployment.md`](../guide/11-deployment.md)。

## 1. 先确认模式（只问一次）

在执行任何安装或接入命令前，先问清楚用户选 **SaveSlot Cloud** 还是 **本机模式**：

- **SaveSlot Cloud（`https://app.saveslot.ai`）**：基于 PostgreSQL 的云端托管服务器模式，Agent 通过 OAuth 连接远程 MCP 地址 `https://api.saveslot.ai/mcp`。
- **本机模式（`@fluxvita/saveslot`）**：在本机运行仅监听 Unix Socket（`~/.saveslot/run/saveslot.sock`）的后台服务与嵌入式 PGlite。需要 **macOS 或 glibc Linux**（暂不支持 Alpine 等 musl 发行版与 Windows 本机模式）以及 **Node `>=24.22.1 <25` 或 `>=26.12.1`**。

## 2. Cloud 接入路径

1. 走 CLI 配置路径时，请用户在自己的终端运行 `saveslot login --profile cloud` 登录（无交互式浏览器时加 `--device`；仅在网页端登录不会给 CLI 签发会话）。
2. 将用户的宿主连接到 `https://api.saveslot.ai/mcp`：
   - **Claude Code / Codex（已装 CLI）**：请用户在交互式终端中运行 `saveslot setup --profile cloud`（无 TTY 时会打印计划后直接退出，见 [`../spec/06-cli.md`](../spec/06-cli.md) §3.3）。该命令校验云端配置并通过 OAuth 自动接入检测到的宿主，不打印静态令牌（[`../spec/06-cli.md`](../spec/06-cli.md) §8.2）。
   - **Claude 桌面端**：服务器模式下，请用户在 Claude 桌面端界面中填入自定义连接器地址 `https://api.saveslot.ai/mcp`（[`../spec/06-cli.md`](../spec/06-cli.md) §3.2）。
   - **Cursor / VS Code**：将命令（`saveslot connect cursor --profile cloud` 或 `saveslot connect vscode --profile cloud`）交给用户在自己的终端中运行，由用户亲自应用打印出的配置或命令。这两个宿主均不支持 `--apply`（[`../spec/06-cli.md`](../spec/06-cli.md) §3.2），且 Agent 不得以用户会话代为执行 `connect`（[`../spec/06-cli.md`](../spec/06-cli.md) §8.3）。
   - **无终端脚本 / 连接器（无 OAuth）**：由用户在自己的终端中运行 `saveslot connect http --profile cloud --name "<name>"`（按需用 `--slots` 与 `--scope` 收窄权限），将签发的令牌写入脚本或连接器环境的 `SAVESLOT_TOKEN`；Agent 既不执行 `connect`，也不读取或复述其含令牌的输出（[`../spec/06-cli.md`](../spec/06-cli.md) §8.2、§8.3）。
   - **仅支持托管连接的网页客户端**（如 ChatGPT 或 Claude 网页端）：用户可运行 `saveslot connect generic --profile cloud` 获取远程 MCP 地址（[`../spec/06-cli.md`](../spec/06-cli.md) §3.2），或按 [saveslot.ai/agent-plugins/](https://saveslot.ai/agent-plugins/) 指引接入。
3. 跳到[第 4 节](#4-校验连通并记录第一条真实数据)。

## 3. 本机接入路径

1. **核对环境要求**：检查系统（`uname -s`）与 Node 版本（`node -v`）。若不满足 macOS / glibc Linux 或 Node `>=24.22.1 <25 || >=26.12.1`，停下来提供两个选择：先升级 Node，或改用 SaveSlot Cloud（`https://app.saveslot.ai`）。
2. **安装 CLI 包**：
   ```sh
   npm install -g @fluxvita/saveslot
   ```
   若 Linux 报 `EACCES`，引导用户配置用户级 npm 前缀（`npm config set prefix ~/.npm-global` 并将 `~/.npm-global/bin` 加入 `PATH`，见 [`../spec/06-cli.md`](../spec/06-cli.md) §3），不要建议 `sudo npm install -g`。
3. **执行引导配置**：
   - **支持添加命令的宿主（`claude-code`、`codex`）**：在交互式终端中请用户运行 `saveslot setup`（初始化 `~/.saveslot`、启动本机服务、创建初始 slot、在一次确认后接入已检测宿主且不在终端显示令牌，并安装 `saveslot` skill；[`../spec/06-cli.md`](../spec/06-cli.md) §3.3、§8.2）。
   - **无自动接入的宿主（`cursor`、`claude-desktop`、`vscode`、`generic`）及 Shell/HTTP 令牌**：签发连接属于仅用户会话可执行的操作，且本机 `connect` 会一次性打印令牌（[`../spec/06-cli.md`](../spec/06-cli.md) §3.2、§8.2、§8.3）。将命令（`saveslot connect <host>`）交给用户在自己的终端中运行并亲自将打印出的配置或命令粘入宿主；**不要**以用户会话代跑 `saveslot connect`，也**不要**在对话中读取或复述其包含令牌的输出。
   - **不要直接手改宿主的 MCP 配置文件**（如 `~/.claude.json`、`~/.codex/config.toml`）：一律通过 `saveslot setup` 或由用户自行执行 `saveslot connect <host>` 完成（[`../spec/06-cli.md`](../spec/06-cli.md) §2）。

## 4. 校验连通并记录第一条真实数据

1. 若使用 CLI，可运行 `saveslot snippet <host>` 并请用户在宿主内发送连接校验消息；或直接在已连接宿主中调用 `slot_list` 确认连通。
2. 可选提供 [`../../../packages/skills/README.md`](../../../packages/skills/README.md) 中的 2–3 个官方 Agent Skills 场景供起步（例如 `bills-subscriptions`、`project-keeper`、`shop-orders`、`job-search` 或 `solo-business-crm`）。若用户希望安装到受支持的 CLI 宿主，可执行 `saveslot skill install <host> --skill <id>`。
3. 征得用户确认后，通过 Agent 记录一条真实条目并读回校验（`record_read` / `record_sql`，或命令行运行 `saveslot record read <slot.table>`，见 [`../spec/06-cli.md`](../spec/06-cli.md) §4）。

## 5. 配置过程的安全约定

- **不要以用户会话代签连接，也不要在对话或文件中暴露凭据**：`saveslot connect …` 等仅用户会话可执行的操作（[`../spec/06-cli.md`](../spec/06-cli.md) §8.3）一律交给用户在自己的终端运行；不要读取或复述含一次性令牌的 `connect` 输出，不要请用户把 `SAVESLOT_TOKEN`、`~/.saveslot/credentials/*` 或 OAuth 令牌粘贴进对话，也不要把密钥写入受版本控制的项目文件。
- **未经用户明确确认，不要删除或覆盖已有 `~/.saveslot` 目录**。
- 若本机服务启动失败或宿主无法连通，先运行 `saveslot doctor` 与 `saveslot status` 并回报完整输出，再决定下一步处理。
