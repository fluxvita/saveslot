# SaveSlot · Artifact（目录）

[English](../../../spec/12-artifacts/README.md) · 简体中文

**Artifact 是 Agent 为用户做出来的、slot 数据的长期视图。** 它保存的是一份声明（Artifact Spec）：去哪里查数据（命名的只读查询），查到后用哪些预置区块、怎样排。每次查看时服务端执行声明里的查询，交给渲染器画出来，所以数据始终是最新的，不依赖生成它的 Agent 或对话。

- **自己不写数据**：查看与求值不写 slot 数据；只有操作区块能写，由人本人启用、本人点击（[`05-actions.md`](05-actions.md)）。可以修改的是 Spec 本身（版式、区块、查询），每次修改生成一个新修订。
- **不是 HTML**：Spec 里没有 HTML、脚本、样式、远程资源、内联数据集。样子由渲染端与看的人选的风格决定（[`../13-web-viewer/06-styles.md`](../13-web-viewer/06-styles.md)）。
- **应用层数据**：Artifact 不在租户存储里，不进日志，不随租户导出；存在租户库里一个独立的应用层 schema（[`../02-architecture.md`](../02-architecture.md)「应用层存储」）。

为什么这样设计、哪些做法没选，见决定稿 [`../../process/decisions/viewer-and-artifacts.md`](../../process/decisions/viewer-and-artifacts.md)。操作的参数与结果在 [`../04-contract-types.md`](../04-contract-types.md) §10，规则在 [`../04-contract.md`](../04-contract.md) §18；MCP 工具与 HTTP 端点在 [`../05-surfaces.md`](../05-surfaces.md)，CLI 在 [`../06-cli.md`](../06-cli.md)。待定的取值记在 [`../08-open-questions.md`](../08-open-questions.md)。

## 术语

| 术语 | 一句话 | 定义在 |
|---|---|---|
| Artifact | 一个视图：稳定的 ID、所属租户、引用的 slot、当前修订 | 本页 |
| Spec | Artifact 的声明：标题、参数、查询、区块 | [`01-spec-format.md`](01-spec-format.md) |
| 修订 | 一份不可变的 Spec，带从 1 起的修订号 `rev`；修改时用修订标记 `rev_token`（`<rev>.<恢复次数>`）指它 | [`04-lifecycle.md`](04-lifecycle.md) §1 |
| 查询 | Spec 里命名的一句受限 SQL，在引用的 slot 上执行 | [`01-spec-format.md`](01-spec-format.md) §4 |
| 参数 | 查看者能切换的标量（时间范围、单选），以位置参数传给查询 | [`01-spec-format.md`](01-spec-format.md) §3 |
| 区块 | 页面上的一个组件：按列名从某条查询的结果里取数据画出来 | [`02-blocks.md`](02-blocks.md) |
| 绑定的列 | 区块引用到的查询结果列，按可逐项列举的规则得出 | [`02-blocks.md`](02-blocks.md) §1 |
| 求值 | 按某个修订与一组参数执行全部查询、得到结果 | [`03-evaluation.md`](03-evaluation.md) |
| 共享授权 | 一个 Artifact 对同一部署里另一个账户的许可，对方登录后看得到实时结果 | [`06-sharing.md`](06-sharing.md) |
| 链接 | 每个 Artifact 一个；缺省只有添加的人能用它打开，公开后任何拿到的人不用登录就看得到实时结果 | [`07-public-links.md`](07-public-links.md) |
| 共享哈希 | 盖住查询、参数、绑定的列与引用表定义的哈希；不符时分享暂停 | [`06-sharing.md`](06-sharing.md) §3 |
| 读取来源 | 读取记录里由服务端填写的字段，标明读取来自哪个 Artifact | [`03-evaluation.md`](03-evaluation.md) §6 |

## 标识

| 标识 | 前缀 | 唯一范围 | 怎么生成 |
|---|---|---|---|
| Artifact | `ar_` | 租户内 | 80 位随机数，16 个字符 |
| 共享授权 | `sh_` | 部署内 | 同上 |
| 查看者 | `vw_` | 租户内 | 同上 |
| 链接 | `pl_` | 部署内 | 同上 |

区块 ID、查询名、参数名由 Spec 的作者起，规则见 [`01-spec-format.md`](01-spec-format.md) §1。

## 对象之间的关系

```
租户 ──< Artifact ──< 修订（rev 1, 2, …，不可变）
             └─ 引用一个 slot（slot_id）
```

- 一个 Artifact 引用一个 slot。以后可以引用同一租户内的多个 slot，Spec 以只做加法的方式扩展（[`01-spec-format.md`](01-spec-format.md) §7）。
- slot 被移除时 Artifact 不随之删除（[`04-lifecycle.md`](04-lifecycle.md) §3）。
- 租户删除时，Artifact 与修订一起删除。

## 一次典型的流程

1. Agent 调 `artifact_blocks` 取区块目录与示例，再用 `slot_list` 看 slot 里有哪些表。
2. Agent 写好 Spec，调 `artifact_create` 新建。服务端校验结构、以 Agent 的身份试跑每条查询、按列定义校验绑定；通过就生成修订 1，返回 Artifact ID 与链接。不通过就返回能定位的错误，Agent 按 `path` 改。
3. 有人查看时，服务端以查看者的身份求值（别人分享来的，以所有者的身份，[`06-sharing.md`](06-sharing.md) §4），渲染器按区块顺序画出来。
4. 别的 Agent 往 slot 里写了新数据；下一次查看时求值，看到新数据。
5. 换图表类型、调顺序：任一有 `saveslot.artifact` 的 Agent 改 Spec，生成新修订。

## 各份

| 文件 | 内容 |
|---|---|
| [`01-spec-format.md`](01-spec-format.md) | Spec 的结构、参数、查询、校验与错误、提醒、版本演进、例子 |
| [`02-blocks.md`](02-blocks.md) | 区块的公共字段、绑定的列、绑定形状、共用的数据语义、各区块的字段、给 Agent 的写法指引、布局 |
| [`03-evaluation.md`](03-evaluation.md) | 求值：以谁的身份、可见范围的收窄、参数、执行、结果、读取来源、新鲜度、限流、限额 |
| [`04-lifecycle.md`](04-lifecycle.md) | 修订、删除、slot 被移除、隐私删除、schema 变化 |
| [`05-actions.md`](05-actions.md) | 在页面上写数据：`record` 与 `worklist` 区块、启用、执行、操作记录与撤销 |
| [`06-sharing.md`](06-sharing.md) | 分享给同一部署里的指定账户：共享哈希、暂停与恢复、对方看到什么、撤回 |
| [`07-public-links.md`](07-public-links.md) | 公开给任何拿到链接的人：闸门、刷新与缓存、访问者看到什么、限额、撤回 |
