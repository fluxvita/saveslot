# 决定：slot 建好之后修改策略（`policy.set`）

> 已审（2026-11-30）。不改 K1–K14，不改存储格式。事件格式：启用 09 §10 留好位的形状，`slot.policy_set` 作头事件，`v` 加一（第 4 节）。操作契约：`policy.set` 从"后续"改为要做，参数收窄为只改 `auto_apply`（第 2、5 节）。审过之后按第 8 节落进规格与代码。

要定的（#198）：哪些能改；按旧策略判过、还开着的草稿和事项怎么办；谁能调用；MCP、HTTP、CLI 各自怎么显示、怎么改。

结论：

1. **只改 `auto_apply`**：八个类别的任意子集，空集也可以。`effective_value_rule`、`rank`、`high_impact`、`user_session_only` 这次都不能改。

   > 此后 `policy.set` 扩为两个键：另加 `undo_revoke_others`（`apply` / `user_confirms`），两个键都可选、至少给一个，见 [`undo-of-another-writer-by-policy.md`](undo-of-another-writer-by-policy.md) 第 5 条。下文保留原文，作为当时的记录。

2. **不追溯**：已经开着的 `schema_change` 事项照旧待确认，记下的策略版本不变；改策略不取代、不自动确认任何草稿，也不撤回已经生效的改动。只有改完之后提交的草稿按新策略判。
3. **只有用户会话能调用**：与其他管理类操作相同，连接实例调用报 `insufficient_scope`（`user_session`）。
4. **HTTP** `PUT /v1/slots/{slot}/policy`；**CLI** `saveslot policy set <slot> --allow … --deny …`，先显示改前改后再确认；**MCP** 不提供修改，Agent 从草稿回执里每一项的 `auto` 看出哪些改动当场生效。

## 1. 现在的状况

- 每个 slot 有一份策略，建 slot 时作为那次操作的一员写一条 `slot.policy_set`（初始策略，默认八类全开），之后没有任何操作能改它（契约 §17 `policy.set` 标"后续"，[`07-scope-v1.md`](../../spec/07-scope-v1.md) 3.3）。
- 策略里今天真正起作用的只有 `auto_apply`：一份草稿的每一项改动所属的类别都在里面时自动生效，否则整份进待确认（04-contract `schema_draft`）。`effective_value_rule` 只有 `keep_current`；`rank` 只记不用；`high_impact`、`user_session_only` 恒为空，是保留的形状。
- 判定时用的策略版本已经在记：每个调用方发起的头事件的 `ctx.policy_version`、`item.created` 的 `policy_version`（09 §5.1、§5.8）。改策略不需要为此加任何东西。
- 09 §10 已为这件事留好位："`slot.policy_set` 作为头事件由用户会话产生（没有 `op` 字段、带 `ctx`，是新的形状，`v` 加一）"。

## 2. 能改什么

**只改 `auto_apply`**，取值是 09 §5.4 列的八个类别（`add_table`、`add_derived_table`、`add_optional_field`、`description`、`rename_unused`、`loosen_constraint`、`duplicate_keys`、`restructure_unused`）的任意子集。空集表示一切改动都要确认。

- 不认识的类别、重复的类别报 `invalid_argument`（`param: "auto_apply"`）。顺序不计：事件与结果里一律按 §5.4 列出的次序写，同一个集合总是同一份字节。
- 请求里出现其他策略键（`effective_value_rule`、`rank`、`high_impact`、`user_session_only`）报 `not_in_this_version`，`param` 指到那个键。理由各不相同：
  - `effective_value_rule`：另一个取值 `by_rank` 是系统裁定，后续才有。
  - `rank`：第一版只记不用。允许改，就会出现一个改了之后什么都不变的策略版本，以后系统裁定启用时，旧版本里的秩表突然开始起作用。等它有用时再开放。
  - `high_impact`、`user_session_only`：保留的形状，#198 写明它们不动，除非另外决定。
- 写进事件的仍是**整份策略**：新的 `auto_apply`，其余键从当前策略原样抄过来，`policy_version` 是当前加 1。
- **与当前相同的集合不记事件**，返回当前策略（`policy_version` 不变）。调用方据此看得出什么都没变；重发同一个请求天然是这个结果，所以不需要请求键。

## 3. 开着的草稿和事项

**不追溯，只影响之后提交的草稿。**

- **待确认的 `schema_change` 事项**照旧待确认：它是按提交时的策略判的，`item.created` 记着那时的 `policy_version`。改策略不取代它、不替它确认。新策略下它本可以自动生效的，有两条路：用户（或有权确认的调用方）直接确认它，或者重新提交同一份草稿取代它（新草稿按新策略判，当场生效）。
- **反方向**：收窄策略不撤回已经生效的改动，也不让已经开着的事项多出什么要求。

  > 此后有一处例外：打开 `undo_revoke_others`（`user_confirms`）之后，确认打开之前就开着的撤回、撤销事项，以及对冲突、已标记事项的四种处理，按确认、处理时的策略判，会去掉别的主体的值的只接受用户会话。见 [`undo-of-another-writer-by-policy.md`](undo-of-another-writer-by-policy.md) 第 2.3 条。
- **为什么不重判**：让旧事项改用新策略是 09 §10 的另一项后续，即"重判"（新事件类型 `judge.rejudged`，列出被重判的写入与事项、新的两个版本号）。改策略时顺手自动确认旧草稿，等于在没有人看过的情况下执行一份等确认的草稿，而这份草稿提交时的意图可能早就过时了；重新提交只要一次调用。
- **其他事项**（冲突、待确认的写入、标记）不受影响：它们的判定不读 `auto_apply`，而生效值规则这次不能改。
- **迁移进行中**：可以改。迁移的草稿已经确认，改策略不影响它。
- **同一时刻的草稿**：草稿的提交与 `policy.set` 都排在租户唯一的写者队列里，草稿按它那次操作时的当前策略判，`ctx.policy_version` 照记。

## 4. 事件格式

`slot.policy_set` 的 `v` 从 1 加到 2，只用于新的头事件形状。建 slot 时作为操作一员的那条照旧写 `v` = 1，旧事件的字节不变。

| | `v` = 1（建 slot） | `v` = 2（`policy.set`） |
|---|---|---|
| 是否头事件 | 否，属于 `schema.draft_submitted` 的操作，有 `op` | 是，没有 `op` |
| `actor` | 提交草稿的主体 | 发起修改的用户主体 |
| `ctx` | 无 | 只有 `now` 与 `ruleset_version`（不做判定，同 `slot.removed`）；不带 `policy_version`、`task`、`request_key`、`idempotency` |
| `policy` | 初始策略，`policy_version` 为 1 | 整份新策略，`policy_version` 为当前加 1 |

`apply`：`policy.policy_version` 必须等于这个 slot 当前策略版本加 1，否则停止（不一致）；这个 slot 不存在、已移除时同样停止。然后更新 `slots` 的当前策略指针，与今天相同。

- **旧内核**读到 `v` = 2 的 `slot.policy_set` 就停下（§1.6：不认识的 `v` 停止，不跳过），不会按旧策略继续判。
- **空 slot 的判定不变**：`slot.policy_set` 不论哪个 `v` 都不算记录（[`remove-empty-slot.md`](remove-empty-slot.md) 第 3 节）。只改过策略的 slot 仍能用 `slots.remove` 移除。
- **不改存储格式**：当前策略指针本来就在 `slots` 上，`apply` 原样更新它。

## 5. 操作契约

```ts
interface PolicySetParams {
  slot: SlotName;
  /** 改后的完整集合，不是增量。 */
  auto_apply: Array<"add_table" | "add_derived_table" | "add_optional_field" | "description"
                    | "rename_unused" | "loosen_constraint" | "duplicate_keys" | "restructure_unused">;
}
// 结果：SlotPolicy（types 8.2，改后的当前策略；与当前相同时就是当前策略）
```

- 现在类型文件里的 `PolicySetParams` 是整份策略去掉版本与元数据。收窄成上面这样：第 2 节不让改的键不出现在参数里，请求里出现时报 `not_in_this_version`（第 2 节）。
- 报错：slot 找不到或不在范围 `not_found`（`slot`）；连接实例调用 `insufficient_scope`（`required_scope: "user_session"`）；取值不对 `invalid_argument`；其他策略键 `not_in_this_version`。
- **不做版本前提**（"按我读到的策略版本改，期间被别人改过就拒"）：只有用户会话能改，同一个人在两处同时改策略极少见，参数又是完整集合，后到的照它自己看到的结果生效；CLI 的确认屏显示改前改后。要等一个租户有多个用户（团队）时再加。
- **谁能调用**：只给用户会话，理由在 [`06-cli.md`](../../spec/06-cli.md) 8.3 已写明："策略决定哪些改动不经确认就生效，相当于改确认规则"。Agent 今天能按 scope 确认单个 `schema_change` 事项，那是逐份草稿、事项里看得见改了什么；改策略是对以后所有 Agent 提交的所有草稿一次放行，属于用户的决定。

## 6. 各外化面

| 外化面 | 怎么看 | 怎么改 |
|---|---|---|
| HTTP | `GET /v1/slots/{slot}/policy`（已有，`saveslot.read`） | `PUT /v1/slots/{slot}/policy`，请求体 `{"auto_apply": [...]}`，用户会话；返回改后的策略 |
| CLI | `saveslot policy show <slot>`（已有） | `saveslot policy set <slot> [--allow <类别>]… [--deny <类别>]… [--yes]`，见下 |
| MCP | 不新增。`saveslot_schema_draft` 的回执里每项改动带 `auto`、整份草稿是当场生效还是等确认；`catalog` 的 `schema` 档照旧带当前策略（types 5.x 的 `policy`） | 不提供：管理类操作不进 MCP（契约 §17） |

**CLI**：

- `--allow` 把类别加进 `auto_apply`，`--deny` 拿出来，都可以重复给；同一个类别不能既加又拿（退出码 2）。CLI 先读当前策略（`policy.get`），算出改后的完整集合，再按 `PUT` 发。
- 执行前显示确认屏：每个变化的类别一行，写明改后"当场生效"还是"要确认"，用改动码对用户的说法（如"新增可选字段"）；改后与当前相同时直接说"没有变化"并退出 0，不发请求。没有终端可问、又没给 `--yes` 时不执行（退出码 8，与 `slot remove` 相同）。
- 输出改后的策略版本与完整的 `auto_apply`；`--json` 给 `SlotPolicy`。

## 7. 不选的做法

| 做法 | 为什么不选 | 什么时候重新考虑 |
|---|---|---|
| 改策略时重判开着的 `schema_change` 事项，新策略下能自动生效的直接生效 | 第 3 节：没人看过就执行一份等确认、可能已过时的草稿；它属于后续的"重判"，要新事件类型 | 做"重判"（09 §10）时 |
| 改策略时取代所有开着的 `schema_change` 事项 | 收窄或放宽都让用户手上的确认凭空消失，调用方得重新提交，而事项本身没有错 | 不考虑 |
| 参数是增量（加哪些、去哪些） | 事件里记的是整份策略，内核要按当前策略算一遍，重发一次增量请求的结果还取决于期间有没有别的修改；完整集合重发是同一个结果。增量留在 CLI 一侧（`--allow` / `--deny`） | 不考虑 |
| 带版本前提 | 第 5 节 | 一个租户有多个用户时 |
| 这次一并开放 `rank` | 第 2 节：改了不起作用，以后启用时旧版本里的值突然生效 | 系统裁定启用时 |
| 让有 `saveslot.schema` 的连接实例也能改 | 第 5 节"谁能调用" | 不考虑 |

## 8. 落在哪里

规格（中英两版，审过之后改）：

- 09-event-format：§5.4 `slot.policy_set` 加 `v` = 2 的形状与 `apply` 的核对；§4.1 头事件表里 `slot.policy_set` 一行去掉"保留的形状，第一版不产生"，带 `ctx` 的头事件里把"将来作头事件的"去掉；§5.1 `ctx` 的 `today`、`policy_version` 两行把它与 `slot.removed` 并列（缺省不写）；产生不产生事件的那张表加一行（改策略：是；与当前相同：否）；§10 去掉"slot 策略修改"那一行里已经做了的部分，`high_impact`、`user_session_only` 与成因码 `policy_high_impact` 留着。§5.4 `auto_apply` 一行里"第一版也没有改策略的操作"改成可以由 `policy.set` 改。
- 04-contract：开头"第一版之后"的列举与 §2 的表去掉 `policy.set`；§17 写 `policy.set` 一行（第 2、3、5 节）；`schema_draft` 一节"第一版也没有改策略的操作"改为指向 `policy.set`。
- 04-contract-types：8.2 的 `PolicySetParams`；"第一版之后"的操作表去掉 `policy.set`；错误表加 `policy.set` 一行。
- 05-surfaces：`PUT /v1/slots/{slot}/policy` 去掉"后续"。
- 06-cli：`saveslot policy set` 从 4.9 移到命令表；8.3 去掉"（后续）"。
- 03-data-model/01-objects：「slot 包含什么」里策略可由用户会话修改、不追溯。
- 03-data-model/07-schema-evolution：「什么自动、什么不自动」的"批准"一行补"用户会话可改"。
- 07-scope-v1：3.3 那一行拆开，`policy.set` 做，高影响 ③ 与 `user_session_only` 仍后续；第 7 节随代码的 PR 一起改。
- 08-open-questions："某类操作只接受用户会话的确认"那条里"依赖 `policy.set`"改成依赖已经有了，仍与高影响 ③ 一起后续。
- 11-claims：随上面各处更新索引。

代码（另派）：内核 `policy.set` 操作与 `apply` 的 `v` = 2；contract-core 的参数与事件类型；server 的 `PUT` 路由；CLI 的 `policy set`；契约套件与固定用例。

## 9. 怎么验

- 用户会话把 `add_optional_field` 从 `auto_apply` 拿掉，下一份只加可选字段的草稿进待确认，`ctx.policy_version` 是 2；放回去之后同样的草稿当场生效，`policy_version` 是 3。
- 改策略之前开着的 `schema_change` 事项：改后照旧待确认、`policy_version` 不变；重新提交同一份草稿时，按新策略判。
- 与当前相同的集合：不记事件，返回原 `policy_version`。
- 连接实例调用报 `insufficient_scope`；未知类别、重复类别报 `invalid_argument`；带 `rank` 报 `not_in_this_version`。
- 从空重放与线上相同；`v` = 2 的事件在不认识它的内核上停下（固定用例构造一条日志）。
- 只改过策略的 slot 仍能 `slots.remove`。
