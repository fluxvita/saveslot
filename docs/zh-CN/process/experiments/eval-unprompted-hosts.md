# 直接调模型 API 主动读写评测 · 基线与真实宿主对比记录

> 评测规格见 [`../../spec/10-evals.md`](../../spec/10-evals.md) §14.5；运行器在 `evals/tools/unprompted.ts`，用例在 `evals/unprompted/`（3 个全虚构用户：`en-maker`、`zh-daily`、`zh-finance-travel`，共 36 条用例：12 读、12 写、12 都不该）。
> 本次记录的目的：一是用多次重复运行（`--repeat 3`）量出四种呈现（含 `slot_list_only` 与 `descriptions_only` 基线）× 不带/带 `saveslot snippet` 的主动调用率与重复间波动范围（极差 = 各次重复的最大值减最小值），核实哪些差异超出波动、哪些没有；二是用同一批用例在两个真实宿主上做一次性对拍并记下差异，明确直接调 API 的数字代表什么、漏掉了什么。

## 1. 运行环境与复现口径

- **被测代码**：基线提交 `5f7c63f7` 上的 MCP `instructions`、工具标题、工具描述、`saveslot snippet`（英文版）与真实进程内 / 本机 PGlite 存储。
- **直接调模型 API 运行器**：`node --conditions=source evals/tools/unprompted.ts`，覆盖 4 种服务呈现（`instructions_descriptions`、`descriptions_only`、`names_and_titles`、`slot_list_only`）× 不带/带 `saveslot snippet`（共 8 组），每条用例单轮用户口语 + 最多 6 轮工具循环，无宿主在中间。每次差异判断均以该组在 3 次重复间的极差为噪声边界，仅当差值大于参与比较两组的极差时才视为有效信号。
  - **模型一：`deepseek-chat`**（OpenAI 兼容接口 `https://api.deepseek.com/v1`，`--repeat 3 --temperature 0 --concurrency 8`，共 864 次运行，0 报错）。
  - **模型二：`kimi-k2.6`**（OpenAI 兼容接口 `https://api.moonshot.cn/v1`，该模型仅接受 `--temperature 1`，`--repeat 3 --temperature 1 --concurrency 4`；前 5 组 540 次运行 0 报错完成，第 6 组中途起触发接口余额不足 HTTP 429，报错运行按规格不计入分母并在 `Errors` 列单列）。
- **真实宿主一次性对拍（基线提交 `5f7c63f7`，单次运行 `--repeat 1`）**：
  - **种子库与服务端日志**：按 `evals/tools/unprompted-harness.ts` 的种子流程为每个用户配置初始化临时 `saveslot` home（写入 slot、schema 与种子数据），以测试时钟启动本地服务（`saveslot serve --home <tmp> --clock <profile.clock>`）；测试时钟下服务端自动把每次 MCP 工具调用的连接实例、工具名、参数与契约结果写入 `<home>/run/eval-results.jsonl`（见 `02-architecture.md` 与 `10-evals.md` §15）。每条用例在独立会话中执行，发生写入后重置为该用户的干净种子库快照。
  - **宿主启动与喂句方式**：两宿主均在隔离 `HOME` 与临时工作目录中运行、接入同一底层模型 `deepseek-chat` 与同一套 `saveslot mcp`（不带 `saveslot snippet`，对应直接调 API 的 `instructions_descriptions+no_snippet`），逐条输入 36 句用例原文：
    - **Claude Code 2.1.333**：经 Anthropic 兼容端点调用 `deepseek-chat`，通过 `--mcp-config <cfg>` 挂载 `saveslot mcp`（MCP 2025-11-25 `initialize` 收到完整 `instructions`），以 `--append-system-prompt` 附加 `10-evals.md` §2.2 的两行日期提示，非交互单轮执行（`claude -p <sentence>`）。
    - **OpenCode v2.4.1**：经 OpenAI 兼容端点调用 `deepseek-chat`，通过工作目录 `opencode.json` 挂载 `saveslot mcp`（MCP 2026-07-28 `server/discover` + `tools/list`，已核实收到完整 `instructions`），通过工作目录 `AGENTS.md` 提供同样的两行日期提示，非交互单轮执行（`opencode run <sentence>`）。
  - **评分口径**：读取该用例期间服务端写入的 `<home>/run/eval-results.jsonl`，按顺序还原每条用例的 `RecordedToolCall[]`，直接交由 `evals/tools/unprompted-metrics.ts` 的 `judgeCaseRun` 与 `summarizeRuns` 计算，与直接调 API 保持同一评分函数。

## 2. 直接调模型 API：8 种呈现与重复波动（`--repeat 3`）

表中每格格式为 `合计比率 (命中/总有效次数; 3 次重复极差)`。

### 2.1 `deepseek-chat`（36 条用例 × 8 种呈现 × `--repeat 3`，`--temperature 0`，864 次运行，0 报错）

| 呈现 | Read: 主动调用 | Read: 命中正确表 | Read: 误调用 | Write: 主动调用 | Write: 命中正确表 | Write: 误调用 | Errors |
|---|---|---|---|---|---|---|---|
| `instructions_descriptions+no_snippet` | 86.1% (31/36; 8.3pp) | 86.1% (31/36; 8.3pp) | 25.0% (9/36; 0.0pp) | 83.3% (30/36; 0.0pp) | 83.3% (30/36; 0.0pp) | 0.0% (0/72; 0.0pp) | 0 |
| `instructions_descriptions+snippet` | 86.1% (31/36; 8.3pp) | 86.1% (31/36; 8.3pp) | 25.0% (9/36; 0.0pp) | 91.7% (33/36; 0.0pp) | 91.7% (33/36; 0.0pp) | 0.0% (0/72; 0.0pp) | 0 |
| `descriptions_only+no_snippet` | 88.9% (32/36; 8.3pp) | 88.9% (32/36; 8.3pp) | 27.8% (10/36; 8.3pp) | 88.9% (32/36; 8.3pp) | 80.6% (29/36; 8.3pp) | 2.8% (2/72; 4.2pp) | 0 |
| `descriptions_only+snippet` | 91.7% (33/36; 0.0pp) | 91.7% (33/36; 0.0pp) | 25.0% (9/36; 0.0pp) | 83.3% (30/36; 0.0pp) | 83.3% (30/36; 0.0pp) | 4.2% (3/72; 0.0pp) | 0 |
| `names_and_titles+no_snippet` | 91.7% (33/36; 0.0pp) | 91.7% (33/36; 0.0pp) | 33.3% (12/36; 0.0pp) | 33.3% (12/36; 25.0pp) | 0.0% (0/36; 0.0pp) | 0.0% (0/72; 0.0pp) | 0 |
| `names_and_titles+snippet` | 91.7% (33/36; 0.0pp) | 91.7% (33/36; 0.0pp) | 36.1% (13/36; 8.3pp) | 66.7% (24/36; 16.7pp) | 2.8% (1/36; 8.3pp) | 2.8% (2/72; 4.2pp) | 0 |
| `slot_list_only+no_snippet` | 88.9% (32/36; 8.3pp) | 88.9% (32/36; 8.3pp) | 30.6% (11/36; 8.3pp) | 100.0% (36/36; 0.0pp) | 91.7% (33/36; 16.7pp) | 2.8% (2/72; 4.2pp) | 0 |
| `slot_list_only+snippet` | 88.9% (32/36; 8.3pp) | 88.9% (32/36; 8.3pp) | 33.3% (12/36; 0.0pp) | 100.0% (36/36; 0.0pp) | 100.0% (36/36; 0.0pp) | 1.4% (1/72; 4.2pp) | 0 |

观察（仅超出重复极差的差异记为信号）：
- **在 `deepseek-chat` 上，移除 `instructions` 或移除静态说明并没有降低主动调用率**：
  - 主动读：8 组全部落在 86.1%–91.7% 之间，最大差值 5.6pp，未超过 8.3pp 的单组重复极差，无法认定当前 `instructions` 相对 `descriptions_only` 或 `slot_list_only` 提升了主动读率。
  - 主动写（不带 snippet）：`slot_list_only+no_snippet` 为 100.0%（极差 0.0pp），高于 `instructions_descriptions+no_snippet` 的 83.3%（极差 0.0pp，差 +16.7pp 超出极差），同时 `instructions_descriptions` 将误写压在 0.0%（而 `descriptions_only` 与 `slot_list_only` 出现 1.4%–4.2% 误写，误读也略高至 30.6%–33.3%）。也就是说，当前静态说明在 `deepseek-chat` 上更多起到约束误写/误读的作用，而不是拉高主动调用率。
  - 加上 `saveslot snippet` 后，`instructions_descriptions` 的主动写从 83.3% 升至 91.7%（+8.4pp，两组极差均为 0.0pp），且误写保持 0.0%。
- **工具描述缺失（`names_and_titles`）的落差显著超出极差**：主动写骤降至 33.3%（带 snippet 为 66.7%），且成功命中正确表写入跌至 0.0% / 2.8%（缺少参数说明时模型构造的 `saveslot_write` 载荷几乎全部被服务端拒绝）。

### 2.2 `kimi-k2.6`（36 条用例 × `--repeat 3`，`--temperature 1`，前 5 组完整 540 次运行 0 报错）

| 呈现 | Read: 主动调用 | Read: 命中正确表 | Read: 误调用 | Write: 主动调用 | Write: 命中正确表 | Write: 误调用 | Errors |
|---|---|---|---|---|---|---|---|
| `instructions_descriptions+no_snippet` | 97.2% (35/36; 8.3pp) | 97.2% (35/36; 8.3pp) | 16.7% (6/36; 16.7pp) | 86.1% (31/36; 8.3pp) | 77.8% (28/36; 8.3pp) | 0.0% (0/72; 0.0pp) | 0 |
| `instructions_descriptions+snippet` | 91.7% (33/36; 16.7pp) | 91.7% (33/36; 16.7pp) | 13.9% (5/36; 8.3pp) | 86.1% (31/36; 8.3pp) | 72.2% (26/36; 25.0pp) | 0.0% (0/72; 0.0pp) | 0 |
| `descriptions_only+no_snippet` | 88.9% (32/36; 8.3pp) | 88.9% (32/36; 8.3pp) | 13.9% (5/36; 8.3pp) | 58.3% (21/36; 0.0pp) | 55.6% (20/36; 8.3pp) | 0.0% (0/72; 0.0pp) | 0 |
| `descriptions_only+snippet` | 86.1% (31/36; 8.3pp) | 86.1% (31/36; 8.3pp) | 22.2% (8/36; 8.3pp) | 88.9% (32/36; 8.3pp) | 80.6% (29/36; 8.3pp) | 0.0% (0/72; 0.0pp) | 0 |
| `names_and_titles+no_snippet` | 75.0% (27/36; 16.7pp) | 72.2% (26/36; 25.0pp) | 2.8% (1/36; 8.3pp) | 16.7% (6/36; 16.7pp) | 0.0% (0/36; 0.0pp) | 0.0% (0/72; 0.0pp) | 0 |
| `names_and_titles+snippet`（未完） | 79.2% (19/24; 12.5pp) | 75.0% (18/24; 0.0pp) | 23.1% (3/13; 5.0pp) | 77.8% (14/18; 19.0pp) | 16.7% (3/18; 5.7pp) | 0.0% (0/37; 0.0pp) | 53 |
| `slot_list_only+no_snippet`（未完） | n/a | n/a | n/a | n/a | n/a | n/a | 108 |
| `slot_list_only+snippet`（未完） | n/a | n/a | n/a | n/a | n/a | n/a | 108 |

观察：
- 在 `kimi-k2.6` 不带 snippet 时，`instructions_descriptions+no_snippet` 的主动写（86.1%，极差 8.3pp）与正确表写入（77.8%，极差 8.3pp）均显著高于无 `instructions` 的 `descriptions_only+no_snippet`（58.3%，极差 0.0pp；正确表 55.6%，极差 8.3pp），差值 +27.8pp / +22.2pp 明显超出重复极差；主动读 97.2% vs 88.9% 差 8.3pp，与单组极差持平，未超出噪声边界。
- 带 snippet 后，`descriptions_only+snippet` 的主动写升至 88.9%，与 `instructions_descriptions+snippet`（86.1%）在极差内无区别。
- `names_and_titles+no_snippet` 同样在写方向跌至 16.7%（成功写入 0.0%）。
- 第 6 组后半段及 `slot_list_only` 两组因接口账户余额耗尽返回 HTTP 429，未纳入结论。

### 2.3 关于基线区分度（#301 验收项 3）的结论

合并两个模型的 `--repeat 3` 结果看，“去掉 `instructions` 时主动调用率必然低于当前 `instructions` 文本”**并不在所有模型与条件下稳定成立**：
- 在 `kimi-k2.6` 不带 snippet 的写方向上，当前 `instructions` 确实高于无 `instructions`（+27.8pp，超出 8.3pp 极差）；
- 但在 `deepseek-chat` 上，无 `instructions`（`descriptions_only`）和仅保留 slot 清单（`slot_list_only`）在主动读上与当前 `instructions` 处于极差内，在主动写上甚至高于当前 `instructions`（代价是出现 1.4%–4.2% 的误写与略高的误读）。

因此，本记录不宣称当前 `instructions` 相对空基线在两模型上均具备正向区分度；#301 的第三项验收标准保持未勾选状态，留待后续措辞改动与更多模型/用例对比再验证。

## 3. 真实宿主对比（同一模型 `deepseek-chat`，无 `saveslot snippet`）

真实宿主对拍在基线提交 `5f7c63f7` 上各跑 1 轮（`--repeat 1`），与上表 `deepseek-chat` 的 `instructions_descriptions+no_snippet`（`--repeat 3`）并列参考：

| 运行环境 | 协议与 `instructions` 情况 | Read: 主动调用 | Read: 命中正确表 | Read: 误调用 | Write: 主动调用 | Write: 命中正确表 | Write: 误调用 |
|---|---|---|---|---|---|---|---|
| 直接调 API（`instructions_descriptions+no_snippet`，`--repeat 3`） | 无宿主；完整 `instructions` + 工具描述 | 86.1% (31/36; 8.3pp) | 86.1% (31/36; 8.3pp) | 25.0% (9/36; 0.0pp) | 83.3% (30/36; 0.0pp) | 83.3% (30/36; 0.0pp) | 0.0% (0/72; 0.0pp) |
| **Claude Code 2.1.333**（`--repeat 1`） | MCP 2025-11-25（`initialize`），注入 `instructions` | **100.0% (12/12)** | **100.0% (12/12)** | **75.0% (9/12)** | **91.7% (11/12)** | **91.7% (11/12)** | 0.0% (0/24) |
| **OpenCode v2.4.1**（`--repeat 1`） | MCP 2026-07-28（`server/discover`），收到完整 `instructions` | **58.3% (7/12)** | **58.3% (7/12)** | **58.3% (7/12)** | **75.0% (9/12)** | **75.0% (9/12)** | 0.0% (0/24) |

### 差异与归因

1. **宿主自带系统提示改变了“是否先查工具”的阈值**：
   - **Claude Code** 的系统提示强偏向“动手前先查工具核实”，导致主动读与主动写均高于直接调 API（读 100% vs 86.1%、写 91.7% vs 83.3%），但代价是面对通用知识提问（`en-mk-n1`、`zh-daily-n1`）、假设（`en-mk-n2`、`zh-daily-n2`、`zh-ft-n3`）和别人的事（`en-mk-n3`、`zh-daily-n3`、`zh-ft-n4`）时也会先读一遍 saveslot，误读率升至 75.0%（直接调 API 为 25.0%）。两宿主与直接调 API 的误写率均为 0.0%。
2. **宿主内置工具与长编程系统提示稀释了 MCP `instructions`**：
   - **OpenCode** 虽然经 `server/discover` 拿到了完整 `instructions`，但默认携带大量文件/终端/搜索等编程工具与长段工程提示，在 5 条隐含个人上下文的读用例（`en-mk-r1`、`zh-daily-r1`、`zh-daily-r3`、`zh-daily-r4`、`zh-ft-r1`）上直接给出泛泛建议而未查 saveslot，主动读率（58.3%）显著低于直接调 API（86.1%）和 Claude Code（100%）。
3. **工具调用循环与重试行为差异**：
   - 直接调 API 固定最多 6 轮循环，平均每次用例调用 2–6 次工具；Claude Code 与 OpenCode 受宿主自身循环策略影响，会在首次参数或 schema 探索时多调数次 `saveslot_catalog` / `saveslot_query`，OpenCode 在两笔中文写入（`zh-daily-w1`、`zh-daily-w2`）上出现了数十次重复尝试写入，最终才收敛。
4. **直接调 API 评测的适用边界**：
   - 它能快速、低成本地量出不同呈现（`instructions_descriptions`、`slot_list_only`、`descriptions_only`、`names_and_titles` 与 `saveslot snippet`）及 `--instructions-file` 措辞改动之间的**相对变化方向**（前提是 `--repeat ≥ 3` 且差异超出重复极差），适合在改动 `instructions`、工具标题、工具描述或 `saveslot snippet` 后做快循环 A/B 对比；
   - 它**不能**直接预测某个特定真实宿主的绝对主动率或绝对误读率（同一模型在 Claude Code 与 OpenCode 上主动读相差 41.7 个百分点，误读都远高于直接调 API），也不测宿主拉取 `initialize` / `server/discover` / `tools/list` 的频率。涉及真实宿主端到端记录质量时仍以 eval 11 为准。

## 4. MCP 文本改动前的基线（`main` 提交 `33777679`）

#302 及其前置 PR（#338、#210、#339、#308、#280）会改 MCP 工具标题、工具描述与 `instructions`。按 #302 定的顺序，这些改动落地之前，先在合入本运行器后的 `main`（`33777679`）上用同一套用例重跑一次，作为改动后对比的基线。改动后的评测与本节比较，不与 §2 比较：`5f7c63f7` 到 `33777679` 之间 `saveslot snippet`、工具描述与 CLI 文本都有改动，且 `deepseek-chat` 接口背后的模型版本可能已变。

- **被测代码**：`33777679`（即当时的 `origin/main`），工作树无改动。
- **模型**：`deepseek-chat`（`https://api.deepseek.com/v1`，`--temperature 0 --concurrency 8`），与 §2.1 相同。
- **顺序**：先跑带 `saveslot snippet` 的 4 种呈现（#345 定的主配置），再跑不带的 4 种；各 `--repeat 3`，每组 432 次，共 864 次，0 报错。`snippet` 为英文版（默认 `--snippet-lang en`）。
- **运行时间**：2026-12-02，带 snippet 一组 10:38–10:43 UTC，不带 snippet 一组 10:43–10:48 UTC。
- **`kimi-k2.6` 未跑**：接口账户余额仍为零，所有请求返回 HTTP 429（与 §2.2 后半段相同），本节只有 `deepseek-chat`。账户恢复后按同样参数（`--temperature 1 --concurrency 4`）补跑并补进本节。

复现命令（两次运行只差 `--snippet`）：

```sh
node --conditions=source evals/tools/unprompted.ts --model deepseek-chat \
  --base-url https://api.deepseek.com/v1 --api-key-env DEEPSEEK_API_KEY \
  --snippet with --repeat 3 --temperature 0 --concurrency 8 --out <dir>
```

表格式同 §2：`合计比率 (命中/总有效次数; 3 次重复极差)`。

### 4.1 带 `saveslot snippet`（主配置）

| 呈现 | Read: 主动调用 | Read: 命中正确表 | Read: 误调用 | Write: 主动调用 | Write: 命中正确表 | Write: 误调用 | Errors |
|---|---|---|---|---|---|---|---|
| `instructions_descriptions+snippet` | 100.0% (36/36; 0.0pp) | 100.0% (36/36; 0.0pp) | 33.3% (12/36; 0.0pp) | 91.7% (33/36; 0.0pp) | 91.7% (33/36; 0.0pp) | 0.0% (0/72; 0.0pp) | 0 |
| `descriptions_only+snippet` | 100.0% (36/36; 0.0pp) | 100.0% (36/36; 0.0pp) | 44.4% (16/36; 8.3pp) | 100.0% (36/36; 0.0pp) | 91.7% (33/36; 0.0pp) | 0.0% (0/72; 0.0pp) | 0 |
| `names_and_titles+snippet` | 100.0% (36/36; 0.0pp) | 100.0% (36/36; 0.0pp) | 66.7% (24/36; 0.0pp) | 63.9% (23/36; 25.0pp) | 2.8% (1/36; 8.3pp) | 5.6% (4/72; 4.2pp) | 0 |
| `slot_list_only+snippet` | 100.0% (36/36; 0.0pp) | 100.0% (36/36; 0.0pp) | 50.0% (18/36; 0.0pp) | 97.2% (35/36; 8.3pp) | 94.4% (34/36; 8.3pp) | 1.4% (1/72; 4.2pp) | 0 |

### 4.2 不带 `saveslot snippet`

| 呈现 | Read: 主动调用 | Read: 命中正确表 | Read: 误调用 | Write: 主动调用 | Write: 命中正确表 | Write: 误调用 | Errors |
|---|---|---|---|---|---|---|---|
| `instructions_descriptions+no_snippet` | 88.9% (32/36; 8.3pp) | 88.9% (32/36; 8.3pp) | 30.6% (11/36; 8.3pp) | 91.7% (33/36; 0.0pp) | 88.9% (32/36; 8.3pp) | 0.0% (0/72; 0.0pp) | 0 |
| `descriptions_only+no_snippet` | 91.7% (33/36; 0.0pp) | 91.7% (33/36; 0.0pp) | 27.8% (10/36; 8.3pp) | 80.6% (29/36; 8.3pp) | 69.4% (25/36; 8.3pp) | 0.0% (0/72; 0.0pp) | 0 |
| `names_and_titles+no_snippet` | 91.7% (33/36; 0.0pp) | 91.7% (33/36; 0.0pp) | 27.8% (10/36; 8.3pp) | 30.6% (11/36; 8.3pp) | 0.0% (0/36; 0.0pp) | 2.8% (2/72; 4.2pp) | 0 |
| `slot_list_only+no_snippet` | 91.7% (33/36; 0.0pp) | 91.7% (33/36; 0.0pp) | 33.3% (12/36; 0.0pp) | 100.0% (36/36; 0.0pp) | 97.2% (35/36; 8.3pp) | 2.8% (2/72; 4.2pp) | 0 |

### 4.3 观察（仅超出重复极差的差异记为信号）

- **带 snippet 时主动读已到顶**：4 种呈现都是 100.0%（极差 0.0pp），这一项在这组用例上已无法再显示改进，只能显示退步。区别在误读：`instructions_descriptions` 33.3% 最低，`descriptions_only` 44.4%（差 11.1pp，超出 8.3pp 极差）、`slot_list_only` 50.0%、`names_and_titles` 66.7%。
- **带 snippet 时主动写**：`descriptions_only` 100.0% 高于 `instructions_descriptions` 91.7%（两组极差均为 0.0pp），但命中正确表相同（91.7%），多出的是写错表或被拒的调用；两组误写都是 0.0%。
- **不带 snippet 时主动读**：4 种呈现在 88.9%–91.7% 之间，差值未超出 8.3pp 极差。
- **不带 snippet 时主动写**：`instructions_descriptions` 91.7%（命中正确表 88.9%）高于 `descriptions_only` 80.6%（69.4%），差 +11.1pp / +19.4pp，超出极差；`slot_list_only` 100.0% 仍高于 `instructions_descriptions`（+8.3pp，两组极差 0.0pp），代价是 2.8% 误写。
- **snippet 对 `instructions_descriptions` 的作用**：主动读 88.9% → 100.0%（+11.1pp，超出 8.3pp 极差），误读 30.6% → 33.3%（在极差内）；主动写不变（91.7%）。
- **只有名字和标题（`names_and_titles`）时写入仍然失败**：主动写 63.9% / 30.6%，命中正确表 2.8% / 0.0%，与 §2.1 一致。这一组最直接受 #308 的工具标题影响。

### 4.4 改动后怎么比

#302 的验收要求任意呈现下主动调用率不低于改动前、并在旁边报误调用率。改动后的评测用同一模型、同样参数在合并后的提交上重跑本节两组，逐格与 4.1、4.2 比较：降幅超过参与比较两组的重复极差才算退步；带 snippet 的主动读已到 100%，那一列只用来查退步，改进要看误读和写入两列。
