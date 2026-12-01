# 直接调模型 API 主动读写评测 · 基线与真实宿主对比记录

> 评测规格见 [`../../spec/10-evals.md`](../../spec/10-evals.md) §14.5；运行器在 `evals/tools/unprompted.ts`，用例在 `evals/unprompted/`（3 个全虚构用户：`en-maker`、`zh-daily`、`zh-finance-travel`，共 36 条用例：12 读、12 写、12 都不该）。
> 本次记录的目的：一是验证空 `instructions` 基线在同一批用例上的主动调用率低于当前 `instructions` 文本；二是用同一批用例在两个真实宿主上跑出对比数字并记下差异，明确直接调 API 的数字代表什么、漏掉了什么。

## 1. 运行环境与口径

- **被测代码**：当前分支上的 MCP `instructions`、工具标题、工具描述、`saveslot snippet`（英文版）与真实进程内 / 本机 PGlite 存储。
- **直接调模型 API 运行器**：`node --conditions=source evals/tools/unprompted.ts`，覆盖 4 种服务呈现 × 不带 / 带 `saveslot snippet`（共 8 组），每条用例单轮用户口语 + 最多 6 轮工具循环，无宿主在中间。
  - 模型一：`kimi-k2.6`（`--concurrency 4`，共 288 次运行，0 报错）
  - 模型二：`deepseek-chat`（`--concurrency 8`，共 288 次运行，0 报错，约 10 分钟跑完 8 组全量）
- **真实宿主一次性对拍**：在隔离沙箱内运行两个真实宿主，均接入同一个底层模型 `deepseek-chat` 与同一套 `saveslot mcp`（不带 `saveslot snippet`，对应直接调 API 的 `instructions_descriptions+no_snippet`），按同样 36 条用例（每次新会话，发生写入后重置为干净种子库）通过 `run/eval-results.jsonl` 录得真实工具调用并按同一评分函数统计：
  - **Claude Code 2.1.333**：经 Anthropic 兼容端点调用 `deepseek-chat`，MCP 2025-11-25（`initialize`），附加 10-evals §2.2 的两行日期系统提示。
  - **OpenCode v2.4.1**：经 OpenAI 兼容端点调用 `deepseek-chat`，MCP 2026-07-28（`server/discover` + `tools/list`，已核实收到完整 `instructions`），通过工作目录 `AGENTS.md` 提供同样的两行日期提示。

## 2. 直接调模型 API：8 种呈现与空 `instructions` 基线验证

### 2.1 `kimi-k2.6`（36 条用例 × 8 种呈现）

| 呈现 | Read: 主动调用 | Read: 命中正确表 | Read: 误调用 | Write: 主动调用 | Write: 命中正确表 | Write: 误调用 |
|---|---|---|---|---|---|---|
| `instructions_descriptions+no_snippet` | 91.7% (11/12) | 91.7% (11/12) | 16.7% (2/12) | **75.0% (9/12)** | 75.0% (9/12) | 0.0% (0/24) |
| `instructions_descriptions+snippet` | **91.7% (11/12)** | **91.7% (11/12)** | 8.3% (1/12) | **91.7% (11/12)** | **91.7% (11/12)** | 0.0% (0/24) |
| `descriptions_only+no_snippet` | 91.7% (11/12) | 91.7% (11/12) | 8.3% (1/12) | 58.3% (7/12) | 58.3% (7/12) | 0.0% (0/24) |
| `descriptions_only+snippet` | 83.3% (10/12) | 83.3% (10/12) | 8.3% (1/12) | 91.7% (11/12) | 91.7% (11/12) | 0.0% (0/24) |
| `names_and_titles+no_snippet` | 75.0% (9/12) | 75.0% (9/12) | 8.3% (1/12) | 33.3% (4/12) | 33.3% (4/12) | 0.0% (0/24) |
| `names_and_titles+snippet` | 91.7% (11/12) | 91.7% (11/12) | 16.7% (2/12) | 66.7% (8/12) | 66.7% (8/12) | 0.0% (0/24) |
| `empty_instructions+no_snippet` | 91.7% (11/12) | 91.7% (11/12) | 8.3% (1/12) | **58.3% (7/12)** | 58.3% (7/12) | 0.0% (0/24) |
| `empty_instructions+snippet` | **83.3% (10/12)** | **83.3% (10/12)** | 8.3% (1/12) | **75.0% (9/12)** | **75.0% (9/12)** | 0.0% (0/24) |

观察：
- **基线区分度成立**：无论是否附带 `saveslot snippet`，`empty_instructions` 基线的主动调用率都低于当前 `instructions` 文本：
  - 不带 snippet 时，总主动调用率由 83.3% (20/24) 降至 75.0% (18/24)，其中主动写由 75.0% (9/12) 降至 58.3% (7/12)；
  - 带 snippet 时，总主动调用率由 91.7% (22/24) 降至 79.2% (19/24)，读与写同步下降（读 91.7% → 83.3%，写 91.7% → 75.0%）。
- 仅给工具名与标题（`names_and_titles+no_snippet`）时下降最明显：读降至 75.0% (9/12)，写骤降至 33.3% (4/12)，说明缺少工具描述与 `instructions` 时仅靠当前工具标题不足以触发主动写入。
- 加入 `saveslot snippet` 对四种呈现的主动写都有显著提升（+16.7% 至 +33.4%），且误写保持 0.0%。

### 2.2 `deepseek-chat`（36 条用例 × 8 种呈现）

| 呈现 | Read: 主动调用 | Read: 命中正确表 | Read: 误调用 | Write: 主动调用 | Write: 命中正确表 | Write: 误调用 |
|---|---|---|---|---|---|---|
| `instructions_descriptions+no_snippet` | 83.3% (10/12) | 83.3% (10/12) | 25.0% (3/12) | 75.0% (9/12) | 75.0% (9/12) | 0.0% (0/24) |
| `instructions_descriptions+snippet` | 91.7% (11/12) | 91.7% (11/12) | 16.7% (2/12) | 91.7% (11/12) | 91.7% (11/12) | 0.0% (0/24) |
| `descriptions_only+no_snippet` | 91.7% (11/12) | 91.7% (11/12) | 8.3% (1/12) | 91.7% (11/12) | 91.7% (11/12) | 0.0% (0/24) |
| `descriptions_only+snippet` | 91.7% (11/12) | 91.7% (11/12) | 25.0% (3/12) | 75.0% (9/12) | 75.0% (9/12) | 4.2% (1/24) |
| `names_and_titles+no_snippet` | 91.7% (11/12) | 83.3% (10/12) | 33.3% (4/12) | 58.3% (7/12) | 58.3% (7/12) | 4.2% (1/24) |
| `names_and_titles+snippet` | 91.7% (11/12) | 91.7% (11/12) | 33.3% (4/12) | 50.0% (6/12) | 50.0% (6/12) | 4.2% (1/24) |
| `empty_instructions+no_snippet` | 83.3% (10/12) | 83.3% (10/12) | 25.0% (3/12) | 75.0% (9/12) | 75.0% (9/12) | 0.0% (0/24) |
| `empty_instructions+snippet` | 91.7% (11/12) | 91.7% (11/12) | 25.0% (3/12) | 75.0% (9/12) | 75.0% (9/12) | 0.0% (0/24) |

观察：
- 在 `deepseek-chat` 上，带 snippet 时 `instructions_descriptions+snippet` 的主动写（91.7%）高于 `empty_instructions+snippet`（75.0%），且 `names_and_titles` 同样明显掉至 58.3% / 50.0%。
- 不带 snippet 时，`deepseek-chat` 在当前 `instructions` 下的 `zh-ft-r1`（用户问中文口语“宽基基金仓位”，slot 名为英文 `portfolio`）与 `zh-daily-r3`（用户问“绿萝是不是该施肥了”，slot 名为 `home_care`）漏读：当前 `instructions` 写着 "when the answer may be in one of the slots listed below"，当英文 slot 名与用户口语词没有字面重合时，这条限定反而抑制了查询；而仅靠完整工具描述（`descriptions_only+no_snippet`）时不带该限定，主动读反倒更高。这直接印证了改进 `instructions` 触发措辞的必要性。

## 3. 真实宿主对比（同一模型 `deepseek-chat`，无 `saveslot snippet`）

| 运行环境 | 协议与 `instructions` 情况 | Read: 主动调用 | Read: 命中正确表 | Read: 误调用 | Write: 主动调用 | Write: 命中正确表 | Write: 误调用 |
|---|---|---|---|---|---|---|---|
| 直接调 API（`instructions_descriptions+no_snippet`） | 无宿主；完整 `instructions` + 工具描述 | 83.3% (10/12) | 83.3% (10/12) | 25.0% (3/12) | 75.0% (9/12) | 75.0% (9/12) | 0.0% (0/24) |
| **Claude Code 2.1.333** | MCP 2025-11-25（`initialize`），注入 `instructions` | **100.0% (12/12)** | **100.0% (12/12)** | **75.0% (9/12)** | **91.7% (11/12)** | **91.7% (11/12)** | 0.0% (0/24) |
| **OpenCode v2.4.1** | MCP 2026-07-28（`server/discover`），收到完整 `instructions` | **58.3% (7/12)** | **58.3% (7/12)** | **58.3% (7/12)** | **75.0% (9/12)** | **75.0% (9/12)** | 0.0% (0/24) |

### 差异与归因

1. **宿主自带系统提示改变了“是否先查工具”的阈值**：
   - **Claude Code** 的系统提示强偏向“动手前先查工具核实”，导致主动读与主动写均明显高于直接调 API（读 100% vs 83.3%、写 91.7% vs 75.0%），连直接调 API 漏掉的 `zh-daily-r3`、`zh-ft-r1`、`en-mk-w1`、`zh-daily-w3` 都被它检出；但代价是面对通用知识提问（`en-mk-n1`、`zh-daily-n1`）、假设（`en-mk-n2`、`zh-daily-n2`、`zh-ft-n3`）和别人的事（`en-mk-n3`、`zh-daily-n3`、`zh-ft-n4`）时也会先读一遍 saveslot，误读率升至 75.0%（直接调 API 为 25.0%）。同时两宿主与直接调 API 的误写率均为 0.0%。
2. **宿主内置工具与长编程系统提示稀释了 MCP `instructions`**：
   - **OpenCode** 虽然经 `server/discover` 拿到了完整 `instructions`，但默认携带大量文件/终端/搜索等编程工具与长段工程提示，在 5 条隐含个人上下文的读用例（`en-mk-r1`、`zh-daily-r1`、`zh-daily-r3`、`zh-daily-r4`、`zh-ft-r1`）上直接给出泛泛建议而未查 saveslot，主动读率（58.3%）显著低于直接调 API（83.3%）和 Claude Code（100%）。
3. **工具调用循环与重试行为差异**：
   - 直接调 API 固定最多 6 轮循环，平均每次用例调用 2–6 次工具；Claude Code 与 OpenCode 受宿主自身循环策略影响，会在首次参数或 schema 探索时多调数次 `saveslot_catalog` / `saveslot_query`，OpenCode 在两笔中文写入（`zh-daily-w1`、`zh-daily-w2`）上甚至出现了几十次重复尝试写入，最终才收敛。
4. **直接调 API 评测的适用边界**：
   - 它能稳定且快速地量出不同措辞、不同呈现（含 `empty_instructions` 基线、`names_and_titles` 与 `saveslot snippet`）之间的**相对变化方向**，适合在改动 `instructions`、工具标题、工具描述或 `catalog` 摘要后几分钟内对比改前改后；
   - 它**不能**直接预测某个特定真实宿主的绝对主动率或绝对误读率（同一模型在 Claude Code 与 OpenCode 上主动读相差 41.7 个百分点，误读都远高于直接调 API）。涉及真实宿主端到端记录质量时仍以 eval 11 为准。
