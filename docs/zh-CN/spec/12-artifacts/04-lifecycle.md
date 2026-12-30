# SaveSlot · Artifact · 04 生命周期

[English](../../../spec/12-artifacts/04-lifecycle.md) · 简体中文

> Artifact 存在应用层存储里（租户库里的独立 schema，[`../02-architecture.md`](../02-architecture.md)「应用层存储」），不进日志。本份写它怎么被修改、删除，以及 slot、隐私删除、schema 变化对它的影响。

## 1. 修订

- `artifact.create` 生成修订 1；`artifact.update`、`artifact.restore` 各生成一个新修订，修订号 `rev` 加 1。修订不可变。修订的说明（`note`）与 Spec 一样核对残留的不可信边界标记（`untrusted_marker`）。
- **修订标记**：每个修订另有修订标记 `rev_token`，写成 `<rev>.<恢复次数>`（如 `3.0`；同 `ver` 的 `v57.0`，[`../04-contract.md`](../04-contract.md) §2）。租户从备份恢复之后恢复次数加 1：应用层存储随租户库还原，修订号可能回到更小的值、再被重新用到，而恢复之前拿到的修订标记一个也对不上。`rev` 仍是数字，用于显示与 `artifact.get` 的 `rev`、`restore` 的 `to_rev`。
- 每个 Artifact 保留最近 100 个修订，更早的删掉；`restore` 不能恢复到已删掉的修订（`not_found`，`revision`，比当前修订号大的同样）。修订列表分页（`limit`、`cursor`；默认 20，至多 100）。
- 修改与删除都带 `base_rev`（必填），给的是修订标记：不是当前修订的标记就拒绝（`artifact_outdated`），调用方读当前修订、在它上面重做修改。
- **并发**：`base_rev` 的核对与新修订的插入在同一个事务里，事务持有这个 Artifact 行的锁（`FOR UPDATE`），所以两个基于同一修订的修改只有一个成功，另一个得到 `artifact_outdated`。`artifact_requests` 在请求键上有唯一约束，两个进程不会都执行同一个请求：后到的等前一个结束，或读它的结果。
- **比较基准随修订复制**：新修订沿用上一个修订的某个 `insight` 比较基准时（[`03-evaluation.md`](03-evaluation.md) §5），把基准连同算出它的日志位置（§4）复制进新修订，不指回算出它的那个修订。所以删掉 100 个之前的修订不会让当前修订丢了基准。
- `restore` 把旧修订的 Spec 作为新修订保存，按当前 schema 重新校验与试跑（[`01-spec-format.md`](01-spec-format.md) §6）。恢复 Spec 不回滚任何数据。
- 引用的 slot 不能改：要换 slot，新建一个 Artifact（可以把旧的 Spec 拿来改）。

## 2. 删除

| 发生什么 | Artifact 与修订 |
|---|---|
| `artifact.delete` | 删除 Artifact、它的全部修订与共享授权（[`06-sharing.md`](06-sharing.md)）；它的幂等记录保留到窗口结束，重试不会再做一次；不动 slot 数据；记进 Artifact 删除登记（下面），恢复备份不让它回来 |
| 引用的 slot 被移除 | **保留**，健康状态为 `source_removed`（§3） |
| 引用的 slot 被整个删除（[`../03-data-model/03-deletion.md`](../03-data-model/03-deletion.md)「整个 slot 的删除」） | **保留**；Spec 不在级联里。确认之后（宽限期内与执行后）照 slot 已被移除答，同 §3：每个调用方拿到的应答宽限期内与执行后相同，不从 Artifact 这一侧带出这项删除还能撤回。宽限期内撤回的删除不改 Artifact；撤回之后下一次求值或健康检查照常，在那之前存着的健康状态仍是最近一次结论（[`../04-contract.md`](../04-contract.md) §18 `ArtifactSummary.health`）。求值或健康检查在最后一次看 slot 时，发现它冻结过、又恢复可用，就不存也不答这次得出的结论，重新做一遍。在那一次之后才提交的撤回，不改变这次的回答（slot 已移除）与存下的状态，下一次求值或健康检查照常。保存（`create`、`update`、`restore`）的试跑（[`01-spec-format.md`](01-spec-format.md) §6）将要拒绝这份 Spec 时，先再看一次 slot：在保存找到它之后冻结了或被移除了，就照试跑之后 slot 才没有时那样拒绝，`not_found`（`create` 是 `slot`，另两个是 `artifact`）；冻结过、又恢复可用，就把试跑整个重做一遍，时间预算重新算；都不是，才拒绝这份 Spec |
| 租户删除 | 随租户库删除 |
| 租户从备份恢复 | 应用层存储随租户库还原到备份时的样子，恢复流程再按 Artifact 删除登记把备份之后删掉的 Artifact 删一次（下面）。所以回来的只是备份之后没删过的 Artifact，回到备份时的修订；恢复的输出只列出它们（[`../02-architecture.md`](../02-architecture.md) §8） |
| 隐私删除 | 不动；Spec 正文不在级联范围内，旧修订保留原文（§4） |

删除就是从应用层 schema 里删掉这些行。内核的明文残留清理只认内核的表，不涉及应用层 schema（§4）。

### Artifact 删除登记

应用层存储随租户库一起备份、一起还原，所以备份之后删掉的 Artifact 会随恢复回来；记得删过什么的只能是租户库之外的东西。道理与做法同隐私删除的删除登记（[`../03-data-model/03-deletion.md`](../03-data-model/03-deletion.md)「删除登记：恢复备份不让删除复活」）。

- **放在哪**：锚点存储里（本机模式是服务层自己的文件 `control/artifact-register.json`，与内核的 `control/anchor.json` 并列，写法与它相同：写临时文件、落盘、改名覆盖、目录落盘；服务器模式控制面库的 `anchor_artifact_deletions` 与 `anchor_artifacts`），与租户存储分开存放、分开备份，同删除登记（[`../02-architecture.md`](../02-architecture.md) §8「锚点存储」）。它不在内核的锚点端口上：内核不知道 Artifact，由服务层读写；每次写入同样落盘之后才返回。
- **存什么**：每项只有租户、Artifact ID、删除时刻、写下它的那次删除尝试的标识（随机生成，每次尝试不同）、状态（`intent`：写下了，还不知道应用层的删除事务提交没有；`deleted`：已删除），**不存标题、Spec、修订说明或任何别的文字**。另为每个租户记一个数：已按登记补删到的恢复次数（初值 0）。
- **保留**：同删除登记的登记项，写下之后一直保留，不因时间或执行而移除；只有下面对账认定事务没提交的 `intent` 项被移除。
- **读不了的登记**（本机模式下文件不合形式，或格式比这一版新）照锚点的做法拒绝：租户不打开，它的请求答 `unavailable`。从不重建：重建出来的登记会忘掉那些删除，恢复备份时它们就回来了。`saveslot doctor` 检查这个文件。

**先后**同删除登记的总规则：登记永远不比已提交的删除少删，每一处崩溃都落在多删一侧，再用对账收回。所以同「确认删除」，登记先落盘，应用层的事务后提交：

| 步 | 做什么 |
|---|---|
| ① | 应用层事务开始，取这个 Artifact 行的锁（`FOR UPDATE`），核对 `base_rev`；不符报 `artifact_outdated`，登记什么都不写 |
| ② | 写登记项（`intent`），落盘之后才往下 |
| ③ | 在同一个事务里删掉 Artifact 与它的全部修订（它在 `artifact_requests` 里的幂等记录保留到窗口结束，[`../02-architecture.md`](../02-architecture.md) §8「应用层存储」），写下这次删除自己的幂等记录（不含文字），提交 |
| ④ | 登记项改 `deleted`，然后应答 |

③ 的事务回滚时，先移除这一项再报错；移除不成的留给下面的对账。提交结果不明（COMMIT 已发出、没有收到答复）不算回滚：这一项保持 `intent`，和崩溃之后一样。移除与更正只作用于本次尝试自己写下的那一项。② 之后崩溃，登记是 `intent`，删没删掉看事务提交没有。

**打开租户时**：服务层在内核打开租户（含恢复流程）之后、租户对外服务之前，先比较锚点里当前的恢复次数与登记记下的「已补删到的恢复次数」。租户的应用层存储打不开时（[02-architecture.md](../02-architecture.md) §8「应用层存储」）什么都不做：打不开时不提供任何 Artifact，第一次能打开它时再按下面的规则处理。登记照样要读，读不了同样按下面的规则不打开租户。

- **相同**（其间没有恢复或导入）：对账，以应用层存储为准校正登记。逐项取这个 Artifact 行的锁再判：正在执行的 `artifact.delete` 持有这把锁，对账等它结束。登记在持锁期间校正，且只在那一项仍是读到的那一项（状态和时刻都相同）时才改：其间另一个进程重试的删除已经写了自己的一项，前一次尝试的校正不能把它删掉。

  | 登记 | 应用层存储里这个 Artifact | 动作 |
  |---|---|---|
  | `intent` | 不在 | 改 `deleted`（事务已提交） |
  | `intent` | 在 | 移除登记项（事务没提交，这次删除不存在） |
  | `deleted` | 不在 | 无事可做 |
  | `deleted` | 在 | 删掉它、全部修订与幂等记录：租户库被换成了更早的、恢复流程没有发现（同删除登记的不可能组合）。服务日志记一条，带 Artifact ID |

- **当前的更大**（其间有过恢复；导入同样让恢复次数加 1，那时应用层存储是空的，这一步什么都删不到）：**补删**，以登记为准。登记里每一项（`intent` 与 `deleted`），这个 Artifact 在应用层存储里的，删掉它、全部修订与幂等记录；登记项改 `deleted`。备份里可能还有已删掉的 Artifact 的幂等记录，这个 Artifact 不在的也删掉它的幂等记录。`intent` 也删：恢复之后分不清那次事务提交没有，按多删一侧处理，同删除登记里「`intent` × 没有」进了恢复流程时的做法。然后清掉这个租户全部 Artifact、全部修订上的 `insight` 比较基准：备份里的基准是在这些删除之前算的（[`03-evaluation.md`](03-evaluation.md) §5），之后 `stale` 未知，直到下一次保存。再删掉这个租户的全部共享授权，以及控制面里 Artifact 已不在的那些索引行（[`06-sharing.md`](06-sharing.md) §7）。最后把「已补删到的恢复次数」改为当前的恢复次数。
- **重入**：补删中途停下，恢复次数仍比记下的大，下一次打开（或再跑一次 `server restore`）从头再做一遍；删掉的不在了，再删什么都不做，结果不变。记下的数只在做完之后才改，只增不减。
- **恢复的输出**（`saveslot start --restored`、`saveslot server restore`，[`../06-cli.md`](../06-cli.md)）在补删之后给出：列出回来的 Artifact，补删掉的只给个数，不列出。`server restore` 每个只列 ID 与回到的修订号，不列标题：服务器模式下这份输出给的是运维方，不是用户，标题是用户写的文字，可能转述了个人数据（§4）。本机模式 `start --restored` 的运维方就是用户本人，另列标题。
- 控制面库（本机模式是 `control/`）与租户库被一起恢复时，登记也回到当时，补不了也发现不了；这与删除登记写明的边界相同。

## 3. 引用的 slot 被移除

引用的 slot 被整个删除的，确认之后（宽限期内与执行后）同样照这一节（§2 的表）。

- Artifact 不随之删除。健康状态变为 `source_removed`；用户会话求值时每条查询标 `source_removed`，区块显示「数据来源已删除」（[`03-evaluation.md`](03-evaluation.md) §2）。所有者可以删除它；要改为引用别的 slot，所有者用 CLI 以用户会话导出 Spec（`saveslot artifact get --json`），交给 Agent 新建一个。连接实例在每个操作里都看不到它（`artifact.list` 不列，其余报 `not_found`），不论它的 slot 范围，经它取不到这份 Spec（[`../04-contract.md`](../04-contract.md) §18「可见性」）。
- 移除 slot（`slots.remove`）的回执（`affected_artifacts`）与 CLI 的确认屏列出引用了它的 Artifact。
- 引用按 `slot_id`：移除后用同一个名字新建的 slot 是另一个 slot，不会被接上（[`../03-data-model/01-objects.md`](../03-data-model/01-objects.md)「标识的写法」）。

## 4. 隐私删除

- **Artifact 的 Spec 不在级联范围内**：标题、说明、SQL 字面量、参数的选项、`insight` 正文都可能转述了被删的内容，SaveSlot 不知道。删除预览照「schema 文档本身」的写法如实说明，交给人决定是否修改或删除（[`../03-data-model/03-deletion.md`](../03-data-model/03-deletion.md)）。
- **预览与回执列出引用了相关 slot 的 Artifact**（`affected_artifacts`），并写明：改 Spec 只生成新修订，旧修订保留原文；要去掉全部修订，唯一的办法是删除这个 Artifact（`artifact.delete`）。正在分享给别人的另标明分享给几个账户（`shared_with`，数的是租户里在效的授权，过期而没有打开过的也在内），正公开着的另标明 `public`：转述过的内容，对方或任何拿到链接的人也看得到。它在一个事务里删掉 Artifact 与全部修订（§2 第 ③ 步）；它的幂等记录保留到窗口结束，本来就不存标题、Spec 与修订说明，只有 ID、修订号与结果（[`../02-architecture.md`](../02-architecture.md) §8「应用层存储」）。过了窗口的幂等记录由定期清理物理删除：开着的租户在过期之后一天之内，关闭的租户在下次打开时先清（[`../02-architecture.md`](../02-architecture.md) §8「应用层存储」）。这样删掉的 Artifact 记在 Artifact 删除登记里，之后恢复一份更早的备份，恢复流程会把它、全部修订与幂等记录再删一次，它不会随恢复回来（§2）。
- **这几份列表只是告知**（本节的，以及 §3、§5 的）：凡是读不到列表的情况（应用层存储用不了，或者读的时候失败，包括租户的连接断开），答复里都不带 `affected_artifacts`，并记日志（[`../02-architecture.md`](../02-architecture.md) §9 `affected_artifacts_unlisted`），答复的其余部分不变：预览照样给出，`preview_outdated` 照样带回新预览和新的 `dc_`，已经提交的删除、移除或草稿照样答回执，绝不答成一个表示「什么都没提交」的错误。确认、移除或草稿重发时，列表按重发那一刻重读，不沿用第一次的答复：它不在 [`../04-contract.md`](../04-contract.md) §14 所说「不按当前状态重算」的部分之列，其间新建或删掉的 Artifact 会出现或消失。
- **`insight` 的比较基准在删除执行之后不再算数**：基准由 slot 数据算出（[`03-evaluation.md`](03-evaluation.md) §5），每个基准记着算出它的日志位置，即保存时试跑开始、第一条查询执行之前的租户日志末端（`seq`）。引用的 slot 上有隐私删除在这个位置之后执行了，这个基准**按没有处理**：不给 `stale`，同没有基准，直到下一次保存算出新的。判断时服务层向内核取这个 slot 上最近执行的删除的位置（那项删除的墓碑的 `seq`，`lastExecutedDeletion`，[`../02-architecture.md`](../02-architecture.md) §4「契约操作与内部操作」），比基准记着的位置大就按没有处理。删除执行时不写应用层存储，执行与清除之间没有要补的一步，进程在哪里停下都不会留下按删掉的数据算出、仍被当真的基准。试跑期间执行的删除，墓碑的位置在试跑开始之后，同样让这个基准按没有处理（宁可不给 `stale`）。复制进新修订的基准带着原来的位置，照样判断。恢复备份之后清掉全部基准（§2），与这一条无关。
- 读取来源只记 Artifact ID 与修订号，不含用户内容，随读取记录按现有规则处理。

## 5. schema 变化

- **查询按名字保存，每次求值重新绑定**（同 `sql` 的场合，[`../03-data-model/11-restricted-sql.md`](../03-data-model/11-restricted-sql.md)「三种场合」）。改名后，旧名在最近 10 个 schema 版本内仍能解析并给 `renamed` 提醒（[`../03-data-model/07-schema-evolution.md`](../03-data-model/07-schema-evolution.md)）；之后不再能解析，查询失败，健康状态变为 `broken`。
- **schema 草稿的回执另列受影响的 Artifact**：草稿删表、删字段、改名时，服务层按各 Artifact 当前修订里查询引用的表与字段，算出会受影响的 Artifact，放进回执的 `affected_artifacts`。表与字段取自受限 SQL 的名字解析：服务层对每条查询调内核的 `analyzeSql`（[`../03-data-model/11-restricted-sql.md`](../03-data-model/11-restricted-sql.md)「处理步骤」第 1–6 步，像 `sql` 那样检查并绑定，不执行；[`../02-architecture.md`](../02-architecture.md) §4「契约操作与内部操作」），得到它解析到的表 ID 与字段 ID，与草稿改到的比较。这一步由服务层做：内核不依赖外层（[`../02-architecture.md`](../02-architecture.md) §11）。
  - **操作区块也算**：它的 `table`、`fields` 与 `match` 按草稿的基础版本解析成 ID，与草稿改到的比较（[`05-actions.md`](05-actions.md) §2）。
  - **按草稿的基础版本绑定**：每条查询绑定时，这个 slot 按草稿编译时所基于的版本，所以草稿当场生效还是待确认、请求是否重发，列出的都一样（Artifact 本身按当时的读：其间新建、改过或删掉的会让列表跟着变）。草稿改到了什么，按 ID 从它的编译结果读（`draftNameChanges`，[`../02-architecture.md`](../02-architecture.md) §4）。
  - **在基础版本上就绑不上的查询不算**：它在这份草稿之前就已经坏了，不是这份草稿弄坏的，健康检查已经会报它。
  - **slot 改名只算写了 slot 名的查询**：slot 改名后旧名不再解析（[`../03-data-model/07-schema-evolution.md`](../03-data-model/07-schema-evolution.md)「旧名字还认多久」），把表写成 `slot_name.table_name` 的查询立刻失败；只写表名的按表解析，不受影响。
- 健康检查（[`../04-contract.md`](../04-contract.md) §18「健康检查」）给出失效的查询与区块，Agent 据此修。只是暂时的失败另外标明，不用 Agent 修。
