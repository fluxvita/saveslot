# SaveSlot · 网页查看界面 · 05 浏览与需要人做的步骤

[English](../../../spec/13-web-viewer/05-browsing.md) · 简体中文

人浏览自己的 slot 与数据时网页会话读什么、哪些调用会写，以及需要人做的步骤怎么走：确认、裁决冲突、回退，以及删除的预览、确认与撤回。页面、导航与视觉不在规格里写（[`README.md`](README.md)）；管理类操作与要重新验证的操作不在这一份里。

## 1. 读什么

每个页面都经 [`README.md`](README.md)「做什么」表里的操作来读，走 `/web`，语义同 `/v1`（[`02-sessions.md`](02-sessions.md) §3）。按显示的内容：

| 显示什么 | 操作与参数 |
|---|---|
| 各个 slot，各带行数与未决事项数 | `catalog`（`list`，`counts: true`） |
| 一个 slot 的表与字段，带展示名 | `catalog`（`list`，再 `table`）；`label` 按页面的语言挑（03-data-model/07-schema-evolution.md「展示名」） |
| 一张表的记录：一页，带过滤与排序 | `query`，带 `where`、`order`、`limit`、`cursor` |
| 一条记录 | `query` 带 `row`（事件类与无时间表）或 `entity`（状态类表） |
| 一条记录的历史 | `history`（`timeline`；某个时刻的样子用 `as_of`） |
| 一条记录的源数据 | `sources`（`get`）：原文与它产生了什么（至多 50 条，另给总数） |
| 待处理事项：列表 | `pending`（列表，`summary: true`） |
| 待处理事项：一项 | `pending`（详情） |
| 读取审计 | `reads.list` |
| 连接实例，带 scope、slot 范围与最近使用 | `connections.list`（能对它做什么见 §11） |

页面只读它显示的；列表不为了填满自己去逐项取详情。

## 2. 读与读取记录

- **网页会话的读不进读取记录，也不拿过去的读当作看过**：§1 的读都不写 `read_log`、不更新 `last_read`，也不按此前的读兜底（[`02-sessions.md`](02-sessions.md) §1）（03-data-model/02-integrity-and-records.md「读取记录：read_log」）。这是人在看自己的数据；读取记录记的是连接实例读了什么，以及命令行、API 上用户会话读了什么。服务器模式下部署方打开了调用记录时，部署方能从中看到网页会话什么时候调了哪个操作，看不到读了什么；用户自己看不到，本机模式没有调用记录（[`../02-architecture.md`](../02-architecture.md) 第 9 节「调用记录」）。
- **列表不带值**：`pending` 带 `summary` 时，每项给涉及的字段、改动数或删除的规模，从不给值。`item_ver` 只由一项的详情给出（[`../04-contract.md`](../04-contract.md) 第 2 节），页面这时才能给出它的处理方式；`/web` 上不按此前的读兜底（[`02-sessions.md`](02-sessions.md) §1）。
- **读取审计页**列出连接实例与用户会话读了什么；不含人在查看界面里看过的，并且写明这一点。按 slot 筛选时，写明不记录涉及哪些 slot 的列表与搜索（[`../04-contract.md`](../04-contract.md) 第 17 节 `reads.list`）不在其中。
- **页面不自己重读**（§7）。

## 3. 数据标记与背后的事项

- **显示的每个值都带上它的标记**，照行给的（04-contract-types.md `Marks`；派生行上是 `InputMarks`）：有争议、待确认、已标记、已更正、已撤销、部分已删除、待删除，以及所引用的行的标记。`possibly_affected`（及其在 `marks_summary` 里的计数）按调用方读过什么来算，`/web` 上不给（[`02-sessions.md`](02-sessions.md) §1）。页面不丢标记，也不把不同种类的标记合成一个。
- **带事项的标记链到那个事项**：`disputed`、`awaiting`、`flagged`、`pending_deletion` 链到各自 `item` 的详情；派生行的 `InputMarks.items` 链到各自的事项。链接用事项的 ID（§8）。
- 外部只读表的行标 `linked`；不带事项，也不链到事项。

## 4. 不改数据

- 页面不编辑单元格，不新增也不删除记录。写数据的是 Agent 与程序；人要改一条记录，交代给 Agent（[`README.md`](README.md)）。
- 能写的只有 `resolve`（§5）、`delete`（§6），以及改动 Artifact 的那几个操作（`artifact.update`、`artifact.restore`、`artifact.delete`；[`../12-artifacts/`](../12-artifacts/)），记在用户主体名下，`via` 是 `call`（[`02-sessions.md`](02-sessions.md) §1）。`deletion_preview` 不写数据：它给出 `delete` 要确认的那个码。

## 5. 确认、裁决冲突、回退

- 一项的详情给出它的处理方式（`decisions`），页面只给这些。处理经 `resolve` 提交，带所显示的详情的 `item_ver`：`/web` 上没有按读取的兜底（[`02-sessions.md`](02-sessions.md) §1）。`schema_change` 事项的影响预览带 `source_deletion_lost` 时，页面在确认之前写明在哪几张表里写过记录的来源之后不能再删（它在别的表里写的也一样）、要删的先删并等删除执行完；确认之后按回执再写一次。
- **一项只给用户会话的处理方式**（`user_session_only`）不在查看界面里做：`resolve` 对网页会话拒绝它（[`02-sessions.md`](02-sessions.md) §3）。页面显示这一项，以及去哪里处理：服务器模式是它的 `confirm_url`，服务来源自己的确认页；本机模式是命令行（`saveslot pending resolve <pi_…> <decision>`）。
- 这一项在这之后变了时，`resolve` 答 `confirmation_mismatch`，附 `current`（这一项此刻的详情）；页面显示它、再问一次，不自己重发。这之后已经关了的一项答 `item_closed`。
- 这几步不加重新验证：做这些就是查看界面的用途（决定记录 [`viewer-and-artifacts.md`](../../process/decisions/viewer-and-artifacts.md) §2「残余」）。

## 6. 删除：预览、确认、撤回

- **按源数据删**（隐私删除）：删任何东西之前，页面先显示 `deletion_preview` 的结果：受影响的行、来源、读到它们的 Artifact，以及 `grace_until`（宽限期到什么时候结束），并写明什么会让它提前不能撤回：删除改动的行又有写入。回执与未决的事项也这样写。人用 `delete` 带预览的 `dc_` 确认。宽限期里，这次删除的事项经 `resolve` 提供 `cancel`；它的详情列出要删的来源与行（各至多 50 条），以及要先于它撤回的删除（`cancel_first`），各带到期时刻与它的事项链接；撤回之后，页面以同样的写法列出同样的行上或与之牵连的行上还剩的删除（`still_pending`）。
- 预览与确认都不加重新验证；宽限期就是兜底。
- **整个 slot 的删除**不在查看界面里做：整个 slot 的 `deletion_preview` 与 `delete`，带不带 `immediate`，都对网页会话拒绝（[`02-sessions.md`](02-sessions.md) §3），因为查看界面撤不回它（03-data-model/03-deletion.md「整个 slot 的删除」）。
- 被整个 slot 的删除冻结的 slot，对查看界面也不存在，和对任何调用方一样（03-data-model/03-deletion.md「整个 slot 的删除」）：它的页面按从未存在过的 slot 回答（§8）。

## 7. 变化之后重读

查看界面经 `/web` 上的 `activity` 得知变化，上限与规则照 [`02-sessions.md`](02-sessions.md) §3。条目涉及浏览页显示的一张表、或它列出的待处理事项所在的 slot 时，页面提示可能有更新的数据，只在人要求时才重读。Artifact 页面照它自己的规则（[`02-sessions.md`](02-sessions.md) §3）。

页面的长轮询计入「用户的各会话合计」那一档上限（[`02-sessions.md`](02-sessions.md) §3）；答 `rate_limited`（`busy`）时按 `retry_after` 再试。

## 8. 页面地址

页面有只由 ID 组成的固定地址，所以 Agent 给出的链接在改名之后照样有效：

| 页面 | 在查看界面来源上的地址 |
|---|---|
| 一个 slot | `/slots/{slot_id}` |
| 一张表 | `/slots/{slot_id}/tables/{table_id}` |
| 一条记录 | `/slots/{slot_id}/tables/{table_id}/rows/{id}`：`id` 是行 ID（`r_…`）或实体 ID（`e_…`） |
| 一项待处理事项 | `/pending/{item_id}` |
| 一个 Artifact | `/artifacts/{artifact_id}`（[`01-origins.md`](01-origins.md)） |

- 名字只用来显示，从不进地址。`table_id` 从 `catalog` 取。
- 已被移除、被冻结、不在这个会话看得到的范围里、或从未存在过的 slot、表、记录或事项，一律答同一个「找不到」页；页面不说是哪一种。

## 9. 残余

一个不是本人的网页会话（服务器模式被偷的 Cookie，或被注入查看界面页面的脚本），用这一章的操作，在先发布的 Artifact 之外还能做的：

- **读**：每个 slot 的数据、它的历史与源数据、待处理事项、读取审计与连接实例，和用户本人一样。它不留读取记录（§2）；服务器模式下部署方打开了调用记录时，部署方看得到调了哪些操作，否则只留下它最后一次调 `activity` 的时刻（`activity_last_seen`），以及服务器模式下每签发一个 `confirm_url` 写的一行 `confirmations`。
- **处理事项**：确认、拒绝、裁决冲突、回退，只给用户会话的处理方式除外（§5）。
- **按源数据删除**，以及撤回这样的删除。确认了的删除有宽限期，本人在这期间能从查看界面或命令行撤回（§6）。
- **做不到的**：整个 slot 的删除（§6）、只给用户会话的处理方式（§5）、任何要重新验证的操作，以及 `/v1` 上的任何调用（[`02-sessions.md`](02-sessions.md) §1）。

防线是查看界面整体的那几道：查看界面的来源与服务来源分开、它的内容安全策略（[`01-origins.md`](01-origins.md)），以及网页会话随派生它的那次登录一起作废（[`02-sessions.md`](02-sessions.md) §2.3）。

## 10. 抽屉与弹层

盖在页面上打开的东西（源数据详情、删除，Artifact 的历史版本、健康状态、版式与删除，以及管理的步骤）是模态的，对键盘与读屏同样如此：打开时焦点移入；关闭之前，后面页面上的内容都够不到；关闭时焦点还给打开它的元素（从菜单项打开的，还给菜单按钮）。一个盖在另一个上时，以上只对最上面的那个成立，关掉它就回到下面那个。Esc 关闭最上面的那个；版式编辑例外，里面有还没保存的改动。

## 11. 管理连接实例与 slot

吊销、改名、收窄一个连接实例，在连接实例列表里它那一行上做；移除空 slot，在它自己的页面上做。服务接受什么，见 [`02-sessions.md`](02-sessions.md) §3.2。

- **每一步问一次**：弹层里写明做了会怎样。吊销连接实例与移除 slot，写明不能撤销。移除 slot 还写明：只看得到这个 slot 的连接实例此后什么都看不到，以后同名新建的 slot 也不会给它。
- **已吊销或已停用的连接实例没有按钮**：它不再给出访问，这里没有什么要管理的；给它改名用命令行。
- **不给一定会被拒的按钮**：只看得到一个 slot 或一个也看不到的连接实例，不能再收窄；现在有行或有未决事项的 slot 没有移除按钮。两样都没有的 slot 仍可能有过记录：由服务判断，页面说明被拒是什么意思。
- **收窄**列出范围内的 slot，范围是全部的列出现有的每个 slot，并写明以后新建的 slot 就看不到了。一个也不选时不提交。写明正在等待删除的 slot 会一并移出，并给出把它加回来的命令。
- **做完之后**，页面写明做了什么，把焦点移到那里，并重新读列表；移除 slot 之后回到 slot 列表，由列表页写明。
