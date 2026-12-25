# 决定：托管文件存储的生命周期（`#53`）

> 待审。改动面（设计定稿，本决定不直接实现文件存储，实现按第 13 节分批落地于 0.7.0）：
> - **核心原则与边界**：**禁止在 PostgreSQL 租户库中引入 `blob` / `bytea` 业务字段或将原始文件字节写入事件日志**；原始字节始终存放在可替换的伴随存储端口 `BlobStore`（本机目录 / 对象存储），SQL 与日志只保存不透明逻辑标识 `FileId`（`fl_…`）与可删除元数据（第 1–2 节）。
> - **内核不变量（K1、K3、K4、K10、K11、K12）**：结构化 `(b)` 状态重放完全不依赖 `BlobStore` 可用性，也不调用 OCR/模型（K12）；`managed_files` 严格为 `(b)` 类只由 `apply` 维护，物理清理进度 `blob_purge_progress` 与巡检记录 `blob_scrub_status` 归 `(c)` 类（与 `residue_progress` 同构，严格守住 K3 与 `log.reconcile`）；伴随原件字节归类为不可重算的证据字节；K11 延伸至 `BlobStore` 异步物理抹除与锚点删除登记防复活（第 2、6、10 节）。
> - **事件、存储、锚点与导出版本**（第 9 节）：明确列出事件格式版本步进（`source.recorded` 新 `v`、新头事件 `source.file_attached`、`tenant.imported` 新 `v`、`deletion.confirmed` / `deletion.executed` 新 `v`）、租户存储格式步进与从前序发布版的升级步骤、单一张锚点删除登记扩展可选 `file_ids` 与控制面 `control` / `oauth` 两组表格式步进，以及 `--include-files` 归档包外层格式 `saveslot_bundle: 1`。顺手修正 [`09-event-format.md`](../../spec/09-event-format.md) §5.6 与 [`04-contract-types.md`](../../spec/04-contract-types.md) §2 关于 `file_ref.sha256` 是否必填的不一致，并修正既有文档中"以后加 blob 引用结构不变"的笼统说法（第 1 节）。
> - **操作契约与外化面**：新增暂存上传（HTTP `POST /v1/uploads`、绑定请求连接实例的一次性上传页与 `GET /v1/upload-sessions/{token_id}` 状态取回、CLI `saveslot source upload`）、原件流式下载（`GET /v1/sources/{id}/content`）、旧 `file_ref` 与导入缺字节文件的补传（`sources.attach`）与带原件导出归档包；MCP 工具参数绝不接收 base64 原始字节（第 4、7 节）。
> - **讲解**：更新定位、数据模型、删除边界与部署指南中关于文件证据的说明（两版同步）。
>
> 审过之后，既有规格澄清（含 `sha256` 矛盾修正）先行落进两版规格与讲解；实现按第 13 节拆为后续 issue。本决定稿不关闭 `#53`。

要定的（#53）：照片、发票、体检单、录音是大量记录的原始证据；仅有外部 `file_ref` 时，"证据在 saveslot 中、可溯源、可隐私删除"对它们并不成立。对象存储不具备与 SQL 共享事务的能力，且原始字节无法从元数据或抽取出的结构化值重算。本决定在不动第一版范围的前提下，定清托管文件的标识分层、去重与授权边界、上传与崩溃一致性、抽取与确定性重放、删除与备份恢复、导出/导入与历史补传、版本演进与升级路径，并给出完整的小票端到端推演。

结论：

1. **三层标识彻底分离**：业务证据 `SourceId`（`s_…`）、不可变逻辑文件版本 `FileId`（`fl_…`，系统生成不透明 80 位 Crockford Base32）、物理对象键 `BlobKey`（`BlobStore` 内部实现细节，永不进日志、永不对外暴露）。**绝不用 `sha256`、文件名或 URL 当永久逻辑标识或删除标识。**
2. **严禁在 PostgreSQL 中建 `blob` / `bytea` 字段或存文件字节**。第一版托管文件只作为源数据（证据，新种类 `file`），不新增业务级 `file` 字段类型；未来若支持文档/证件资产类的业务 `file` 字段，数据库列与日志里也只存不透明 `fl_…` 引用。同时在工具指引与规则里明确禁止 Agent 将图片/PDF 以 base64 塞进 `text` 字段。
3. **零跨租户、零跨 slot 去重**。相同字节不等于同一份源数据；跨 slot 各自保存独立 `fl_…` 与物理对象，删一边绝不影响另一边。同一 slot 内多次写入复用同一托管原件，直接沿用现有 `source_ref`（指向同一 `s_…`）。
4. **两阶段写入（先落盘暂存，再随 `write` 原子绑定并清掉暂存行）**。二进制字节不进 MCP 工具参数，也不进 Postgres 日志；绑定前先无锁核对 `upload_ledger` 归属与未过期再调用 `promote`，绑定成功同事务删除 `upload_ledger` 行（避免元数据第二份副本残留）并写入 `managed_files`；绑定与暂存 GC 通过 `upload_ledger` 同一 SQL 行锁严格互斥。
5. **结构化重放零依赖 Blob、零调用模型（K12）**。`managed_files` 严格为 `(b)` 类只由 `apply` 维护（仅存日志决定的 `bound` / `replaced` / `pending_deletion` / `erased` 四种状态与 `import_bytes` 标记），后台物理清理进度放在 `(c)` 类 `blob_purge_progress`；OCR 与图片理解在写入前由调用方完成，关键文本放进 `file.excerpt`；缩略图为 `(c)` 类可丢弃缓存。读原件明确区分六种结果：`available`、`pending_deletion`、`erased`（`410 file_erased`）、`bytes_not_included`、`missing`、`corrupt`。
6. **复用单一张锚点删除登记 + 异步物理抹除**。不另建第二张锚点表，直接在既有锚点删除登记项（`DeletionEntry`）新增可选 `file_ids?: FileId[]`，严格沿用既有「确认前先写 `intent` → 事务提交改 `pending` → 墓碑后改 `executed`」的写序、对账表与恢复流程；恢复流程对已执行登记强制补删 `BlobStore` 并清扫因「对象备份新于 SQL 备份」产生的未引用绑定孤儿后才对外服务。
7. **两档导出 + `tenant.imported` 显式记账 + `source.file_attached` 统一补传**。仅日志 NDJSON 导出导入时由 `tenant.imported` 明确记下 `export.files: "omitted"`，使 `bytes_not_included` 与 `missing` 可从日志确定区分；`--include-files` 归档包采用 `saveslot_bundle: 1` 流式 `.tar` 并将 `blobs/manifest.json` 置于包尾；历史 `file_ref` 与导入缺字节文件统一通过只追加头事件 `source.file_attached` 补传，绝不改写旧事件。

---

## 1. 现在的状况与必须先澄清的两处规格

- **当前只有外部引用 `file_ref`**（[`03-data-model/01-objects.md`](../../spec/03-data-model/01-objects.md)、[`01-positioning.md`](../../spec/01-positioning.md)「后续规划」）：源数据可为 `file_ref`（文件名、MIME、大小、SHA-256、可选 `origin` 与 `excerpt`），saveslot 不保管原件，删除时如实告知外部文件不受管。
- **已有可复用扩展点**：同 slot 内的 `source_ref` 复用、字段级来源、`log_content` 可清空数据块、按事件类型演进的 `v`（[`09-event-format.md`](../../spec/09-event-format.md) §1.6、§3）、`residue_progress` `(c)` 类清理进度模式（[`02-architecture.md`](../../spec/02-architecture.md) §7、§8），以及日志之外防止备份恢复复活删除的锚点删除登记（[`03-data-model/03-deletion.md`](../../spec/03-data-model/03-deletion.md)「删除登记」）。
- **必须修正的规格不一致（`sha256`）**：[`04-contract-types.md`](../../spec/04-contract-types.md) §2 定义 `FileRefSegment.sha256` 为必填，而 [`09-event-format.md`](../../spec/09-event-format.md) §5.6 写 `file` 块的"后三个键可缺"——在六个键 `name, mime, size, sha256, origin, excerpt` 中，`sha256` 落进了后三个。**本决定统一收口为：`file_ref` 的 `sha256` 必填，只有 `origin`、`excerpt`（以及后续可选 `locator`）可缺**，与契约类型和实现校验保持一致。
- **必须修正的笼统说法（"引用结构不变"）**：[`01-positioning.md`](../../spec/01-positioning.md)、[`02-architecture.md`](../../spec/02-architecture.md) §12 与 [`03-data-model/01-objects.md`](../../spec/03-data-model/01-objects.md) 曾简写"将来做文件存储按内容哈希补传，结构不变"。实际分析表明，`sha256` 本身是内容指纹（隐私删除后不能永久留在墓碑或锚点里），也不能充当租户/slot 边界内的删除或访问标识。因此准确口径应为：**外部 `file_ref` 的历史事件与外部引用用法保持不变；托管文件在元数据块新增不透明 `file_id`（`fl_…`），并经 `source.recorded` 新 `v` 与追加事件 `source.file_attached` 接入。**

---

## 2. 身份、存储所有权与 PostgreSQL 禁存 Blob 红线

### 2.1 三层标识与归属

对照 [`03-data-model/01-objects.md`](../../spec/03-data-model/01-objects.md)「标识的写法」新增 `fl_` 前缀（租户内唯一，80 位随机 Crockford Base32，16 个字符，与既有前缀无冲突）：

| 标识 | 归属与生命周期 | 存放在哪 | 能否作为外化定位或删除依据 |
|---|---|---|---|
| `SourceId`（`s_…`，已有） | 归属单个 `slot`，一次证据提交一条 | `source.recorded` 的 `target` 元数据块 | 对外溯源、引用（`source_ref`）、隐私删除目标与下载入口（`/v1/sources/{s_id}/content`） |
| `FileId`（`fl_…`，新增） | 上传时归属租户暂存区；绑定后不可变，永久归属单个 `(slot, s_…)` | 暂存期在 `upload_ledger`；绑定后仅在 `source.recorded`（新 `v`）或 `source.file_attached` 的 `target` 元数据块、`managed_files`、删除事件的 `file_ids` 元数据块与锚点删除登记项 `DeletionEntry.file_ids` | 内部逻辑文件版本与异步物理删除/恢复补删的唯一永久标识（不透明，不含任何内容信息） |
| `BlobKey`（内部字符串） | `BlobStore` 端口内部实现细节 | 仅在 `BlobStore` 适配器按 `(tenant_id, file_id)` 确定性映射（如本机 `<home>/blobs/<fl_…>`、对象存储 `<prefix>/<tenant_id>/<fl_…>`） | **永不进日志、永不进导出清单、永不对外暴露** |

### 2.2 禁止在 PostgreSQL 建 `blob` / `bytea` 字段与证据/业务字段分界

- **严禁在 PostgreSQL 中存原始文件字节**：
  1. saveslot 的 schema 语言（`FieldType`）**绝不新增 `blob` / `bytea` 字段类型**，业务表、版本表与 `log_content` 永远只存结构化值与受限文本；原因：把二进制塞进 Postgres 会让 `log_content`（已占存储体积 ~50%）、WAL、VACUUM 与单行重放吞吐瞬间崩盘，且无法对接对象存储生命周期与流式断点传输。
  2. 在 MCP 工具指引与 `slot_create` / `record_write` 规则中明确约束：**禁止 Agent 把图片、PDF 等二进制内容编码成 base64 / data URI 塞进 `text` 字段**（含超长文本通道 `#704`，其对象仅为 UTF-8 人类可读文本，并由 `#1017` 在写入准入侧拦截）；文件一律走旁路上传获取 `fl_…` 后以证据提交。
- **证据（源数据）vs 业务字段（本阶段不做）**：
  - 0.7.0 托管文件**只作为源数据（证据）**（小票照片、体检报告 PDF、账单截图、语音备忘），用于支撑结构化业务行的字段值。
  - 若未来需要跟踪"某份证件或合同的当前版本"本身作为业务列，另行新增业务字段类型 `file`；该列在 PostgreSQL 与日志里**依然只存不透明 `FileId`（`fl_…`）**，不存字节，与 `ref` 字段只存行 ID 同构。

### 2.3 K12 状态分类与 `BlobStore` 存储端口

原始文件字节无法从日志元数据或抽取出的字段值重算，**不是可丢弃缓存**。在 [`02-architecture.md`](../../spec/02-architecture.md) §3 的三类之外，将其明确归类为 SQL 租户存储之外的**伴随不可变证据存储（Companion Evidence Store）**；同时严格区分日志决定的 `(b)` 类物化状态与本地执行的 `(c)` 类物理清理/巡检进度（与 `residue_progress` 同构，绝不破坏 K3 与 `log.reconcile`）：

| 状态 | 所在存储 | 分类 | 谁维护 | 丢了会怎样 | 导出 / 重放 / 对拍 |
|---|---|---|---|---|---|
| 事件日志 `(a)` | SQL 租户存储 | `(a)` 事实 | `log`（只追加） | 不可恢复 | 必导、必重放 |
| `managed_files` | SQL 租户存储 | `(b)` 物化状态 | **仅 `apply`**（后台任务绝不改写） | 可从 `(a)` 重放完整重建 | 不导；重放重建；**`log.reconcile` 逐行对拍** |
| 已绑定的原件字节 | `BlobStore`（本机目录 / 对象存储） | **伴随事实字节**（日志外不可重算证据） | 上传绑定与异步物理抹除 | 业务表结构化状态不受影响，原件证据永久丢失（读回明确报 `missing`，不伪装成已删） | 仅日志导出不带；`--include-files` 归档包带；**`apply` 重放绝不读它** |
| 未绑定暂存记录 `upload_ledger` 与暂存字节 | SQL + `BlobStore` 暂存区 | `(c)` 本地运行状态 | 上传/绑定/GC（绑定成功同事务删除行） | 尚未提交写入的临时上传失效，调用方重传即可 | 不导、不重放、不对拍 |
| `blob_purge_progress` | SQL 租户存储 | `(c)` 本地运行状态 | `ops` 后台物理清理任务（同 `residue_progress`） | 丢失或落后时，对进度之后的全部 `erased` 墓碑幂等重做 `BlobStore.purge` | 不导、不重放、不对拍 |
| `blob_scrub_status` | SQL 租户存储 | `(c)` 本地运行状态 | 下载损坏观测与 `doctor` 巡检（物理清理完成后同步删行） | 丢失只清上次巡检记录，下次下载或巡检重建 | 不导、不重放、不对拍 |
| 缩略图 / 转码预览缓存 | 查看器本地/对象缓存 | `(c)` 本地运行状态 | 查看器按需生成 | 按需重新生成 | 不导、不重放、不对拍 |
| 锚点删除登记项 `DeletionEntry.file_ids` | 锚点存储（`anchor.json` / 控制面 `anchor_deletions`） | 日志外锚点 | `ops` 复用既有单一张删除登记 | 丢了会削弱备份恢复防复活，与既有删除登记同边界 | 不导，打开对账与恢复流程必核 |

**`managed_files` 关键列（仅由 `apply` 维护）：**

- 主键 `file_id`；索引列 `source_seq`、`source_id`、`slot_id`、`created_op`、`erased_by_seq`（可空）；
- `state`：仅取日志唯一决定的四种状态——**`bound`**（当前活跃已绑定）、**`replaced`**（仅在 `bytes_not_included` 经 `source.file_attached` 换绑新 `fl_…` 后，旧 `fl_…` 记为已被取代）、**`pending_deletion`**（宽限期待删）、**`erased`**（墓碑已落账）；
- `import_bytes`：仅取日志唯一决定的两种值——**`expected`**（本地应有字节）或 **`omitted`**（由 `tenant.imported` 标明本次导入未携带其字节）。

**拟议 `BlobStore` 端口接口**（参考 `packages/kernel/src/store/ports.ts` 风格，定义于服务层/存储抽象层，**内核 `apply` 不依赖它**）：

```ts
export interface BlobPutResult {
  readonly sha256: string;     // 服务端流式计算，64 位小写十六进制
  readonly size: number;       // 精确字节数
  readonly mime: string;       // magic bytes 嗅探出的规范 MIME（ASCII type/subtype）
  readonly width?: number;     // 支持的图片格式确定性提取的像素宽
  readonly height?: number;    // 支持的图片格式确定性提取的像素高
}

export interface BlobReadResult {
  readonly stream: ReadableStream<Uint8Array>;
  readonly size: number;       // 对象存储实际字节数，发送 200 前即与 file.size 核对
}

export type BlobPurgeOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly why: "io_error" | "permission" | "stopped"; readonly detail?: string };

export interface BlobStore {
  /** 流式写入暂存位置并落盘持久化（本机 fsync 文件与目录；对象存储校验 ETag/上传完成）后返回。 */
  putStaging(tenantId: string, fileId: FileId, body: ReadableStream<Uint8Array>, maxBytes: number): Promise<BlobPutResult>;
  /** 将已落盘的暂存对象提升到已绑定位置（本机原子 rename + 目录 fsync；对象存储同键前缀或状态标记）；幂等。 */
  promote(tenantId: string, fileId: FileId): Promise<void>;
  /** 检查已绑定对象是否存在并返回大小（轻量 stat，不读字节）；缺失返回 null。 */
  stat(tenantId: string, fileId: FileId): Promise<{ readonly size: number } | null>;
  /** 打开已绑定原件流；对象缺失返回 null，不伪装成空文件。 */
  open(tenantId: string, fileId: FileId): Promise<BlobReadResult | null>;
  /** 物理抹除对象（含暂存位、已绑定位、对象存储历史版本与未完成分片）：必须先清暂存位再清绑定位（或清完暂存位后复查绑定位），防止并发 promote 在清完绑定位后把暂存对象挪进绑定位留下孤儿；对象已不存在视为 ok: true（幂等）。 */
  purge(tenantId: string, fileId: FileId, opts?: { readonly signal?: AbortSignal }): Promise<BlobPurgeOutcome>;
  /** 列举超龄孤儿暂存对象供暂存 GC 核对清理。 */
  listStagedOlderThan(tenantId: string, beforeIso: string, limit: number): Promise<readonly FileId[]>;
  /** 列举已绑定区对象（恢复后清扫「Blob 备份新于 SQL 备份」孤儿时传无时间阈值；在线巡检传安全窗口 beforeIso）。 */
  listBound(tenantId: string, opts: { readonly olderThanIso?: string; readonly cursor?: string; readonly limit: number }): Promise<{ readonly ids: readonly FileId[]; readonly nextCursor?: string }>;
}
```

---

## 3. 哈希、权限隔离与去重策略

1. **相同字节 ≠ 同一份源数据**：`sha256` 仅作完整性校验与补传比对，**绝不作为逻辑主键、访问令牌或永久删除黑名单**。
2. **明确不做跨租户、不做跨 slot 去重**：
   - 两份相同字节分别上传给 `ledger` 与 `tax`，生成两个独立的 `FileId`（`fl_A`、`fl_B`）与两份物理对象；删除 `ledger` 的源数据时物理抹除 `fl_A`，`tax` 的 `fl_B` 毫发无损，也不必向用户披露"你删了证据但字节还通过共享留着"。
   - **同一 slot 内复用原件**：第一次写入记录为 `s_1`（绑定 `fl_A`）；同一 slot 内后续写入直接传现有的 `source_ref: { id: "s_1" }`，不重复上传、不产生冗余字节，且共用同一源数据生命周期。
3. **授权边界与防存在性探测**：
   - **暂存期 `fl_…`**：只有本租户内归属该暂存行的主体（发起上传的主体，或通道 B 中申领上传页令牌的连接实例，以及用户会话）能将其绑定到写入；其他连接实例尝试绑定一律在 `promote` 之前被拒并报 `404 not_found`（`file`），也不能下载未绑定文件。对已绑定到**当前调用方不可读 slot** 的 `fl_…` 再次尝试绑定，同样报 `404 not_found`（`file`），绝不泄露该 `fl_…` 在范围外已存在。
   - **已绑定 `fl_…`**：**不提供按 `fl_…` 或 `sha256` 裸查/探测接口**；下载统一走 `GET /v1/sources/{s_id}/content`，沿用 `sources` 的 `saveslot.read` + slot 可见范围校验（范围外报 `404 not_found` / `source`，与不存在完全相同）。
   - **删除宽限期内立即断访问**：一旦 `s_id` 被 `deletion.confirmed` 列入待执行删除，下载端点立即返回 `404 not_found`（`source`），同时使缩略图缓存失效。

---

## 4. 上传、绑定与崩溃一致性

### 4.1 两种接入通道（二进制零触碰 LLM 上下文）

- **通道 A（本机 CLI / 有 Shell 的 Agent / 本机 Harness / 直连 HTTP 程序）**：
  - `POST /v1/uploads`（或 CLI `saveslot source upload <path>`），请求体为原始二进制流（`Content-Type` 仅作提示，不盲信）。
  - 可选请求头 `X-File-Name`：**必须为合法 ASCII 请求头值**，采用 **RFC 8187 编码**（`UTF-8''<percent-encoded UTF-8>`，如 `UTF-8''%E5%B0%8F%E7%A5%A8.jpg`）或纯可见 ASCII 百分号编码；解码后须为合法 UTF-8、不含控制字符与路径分隔符 `/` `\`、长度 ≤ 255 字节；不合规报 `400 invalid_argument`（`reason: "malformed"`）。
  - 所需 scope：`saveslot.write`（只读连接不能上传消耗存储配额）。
  - 单文件体积上限：默认 **25 MiB**（本机 `config.toml` 与服务器环境变量 `SAVESLOT_UPLOAD_MAX_BYTES` 可配；超出流式截断并报 `413 too_large`，`reason: "file"`，附 `limit_bytes`；空文件 0 字节报 `400 invalid_argument`，`reason: "malformed"`）。
  - 允许任意通用二进制原件，服务端按 magic bytes 嗅探规范 `mime`；原件下载响应一律带 `X-Content-Type-Options: nosniff`、`Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` 与 `Content-Disposition: attachment`（仅对白名单安全图片/PDF 在查看界面专用来源按沙箱预览，绝不在服务来源或查看界面同源执行 HTML/SVG 脚本）。
- **通道 B（纯远程 MCP / 网页对话宿主，无本地文件系统）**：
  - **MCP 工具参数绝不接收 base64 文件字节**。
  - **上传者归属、一次性上传页令牌与连接实例取回路径（沿用本人确认页令牌绑定模式，[`02-architecture.md`](../../spec/02-architecture.md) §5 `confirmations`）**：
    1. 需要用户上传原件的连接实例（持有 `saveslot.write`）发起上传会话申请，服务端签发短效一次性上传页令牌（`token_id` + 一次性页面链接，默认有效期 15 分钟，存入远程授权组 `upload_page_tokens` 或本机内存瞬态表），令牌明确绑定 **`(tenant_id, issuer_principal_id)`**（即发起请求的连接实例，若由用户会话直接打开控制台上传则绑定用户主体）。
    2. 用户在浏览器登录本人会话打开一次性上传页并上传文件字节；服务端完成 `putStaging` 后，在 `upload_ledger` 中将 **`actor` 记为令牌绑定的 `issuer_principal_id`**，并把该次上传会话的状态更新为 `uploaded`（记下 `file_id` 与服务端提取的元数据摘要）。
    3. **连接实例取回 `fl_…`**：服务端提供上传会话状态查询端点 **`GET /v1/upload-sessions/{token_id}`**（仅对签发该令牌的 `issuer_principal_id` 或用户会话应答，其他主体一律报 `404 not_found`），返回 `{ status: "pending" | "uploaded" | "expired", file_id?, mime?, size?, width?, height?, name_hint? }`（MCP 侧通道 B 创建与查询上传会话是作为既有工具的模式还是独立工具，在后续规格 PR 中对照 [`05-surfaces.md`](../../spec/05-surfaces.md) §9 工具列表 token 预算具名定夺）。签发该令牌的连接实例无需让用户手动复制粘贴不透明 ID，即可取回 `fl_…` 并在 `record_write` / `sources.attach` 中以 `kind: "file"` 传入 `file: "fl_…"`，自然通过 `upload_ledger.actor === caller.actor` 校验；其他连接实例即便拿到了 `fl_…` 也无法冒名绑定。

### 4.2 状态转移表（`upload_ledger` 与 `managed_files` 职责分离）

| 所在表与分类 | 当前状态 | 触发事件 | 目标状态 | 原子性 / 持久性保证 |
|---|---|---|---|---|
| `upload_ledger` `(c)` | — | `POST /v1/uploads` 或通道 B 网页上传开始 | `uploading` | 分配新 `fl_…`，写入 `upload_ledger(file_id, actor, state='uploading', expires_at=now+24h)`（通道 B 的 `actor` 为签发上传页令牌的连接实例） |
| `upload_ledger` `(c)` | `uploading` | `BlobStore.putStaging` 落盘完成 | `staged` | SQL 更新 `upload_ledger` 为 `staged` 并记服务端算出的 `mime, size, sha256, width?, height?, name_hint?`；**只有此事务提交后才向调用方返回 201 与 `fl_…`** |
| `upload_ledger` `(c)` → `managed_files` `(b)` | `staged` | `write`（或 `sources.attach`）绑定 | `upload_ledger` **行被删除**；`managed_files` 插入 `bound` | **先做无锁短读预检**：核对 `upload_ledger` 存在、`state='staged'`、归属当前主体且 `expires_at >= now`（`sources.attach` 一并核对 `sha256` 与 `size`）；预检不通过立刻拒绝，**绝不调 `promote`**。预检通过后调 `BlobStore.promote(tenant, fl_…)`（幂等），再在串行 `write` 事务内执行 `DELETE FROM upload_ledger WHERE file_id=$1 AND actor_allowed AND state='staged' AND expires_at >= $now RETURNING ...`（影响行数必须为 1），同事务写事件并由 `apply` 插入 `managed_files(state='bound', import_bytes='expected')`。**绑定提交后 `upload_ledger` 不留任何文件名、哈希或尺寸副本** |
| `upload_ledger` `(c)` | `staged` / `uploading` | 超过 TTL（默认 24h）触发 GC | `expiring` → 行删除 | GC 先在 SQL 事务执行 `UPDATE upload_ledger SET state='expiring' WHERE file_id=$1 AND state IN ('uploading','staged') AND expires_at < $now`；成功后调 `BlobStore.purge`，再 `DELETE FROM upload_ledger WHERE file_id=$1`。**与绑定事务的 `DELETE` 在同一 SQL 行锁上严格互斥，消除竞态** |
| `managed_files` `(b)` | `bound`（`file_ids` 内） | `deletion.confirmed`（逐条或整 slot） | `pending_deletion`（`replaced` 保持不变） | 按既有删除登记顺序：先写锚点删除登记 `intent`（带该源/该 slot **全部非 `erased`** `file_ids`，含 `replaced` 供恢复补删，不含已 `erased`）→ 提交租户写事务，`apply` 严格只按事件的 `file_ids` 将其中 **`bound`** 行置为 `pending_deletion`（`replaced` 行保持 `replaced`，不碰已 `erased` 行）→ 锚点改 `pending`。提交后立即切断下载并清缩略图缓存 |
| `managed_files` `(b)` | `pending_deletion`（`file_ids` 内） | `deletion.cancelled` | `bound`（`replaced` 保持不变） | 先提交租户撤回事务，`apply` 严格只按所撤回删除的 `file_ids` 将其中 **`pending_deletion`** 行恢复为 `bound`（`replaced` 行保持 `replaced`，绝不误复活为第二个 `bound`）→ 锚点改 `cancelled`。下载立即恢复 |
| `managed_files` `(b)` | `pending_deletion` / `replaced`（`file_ids` 内） | `deletion.executed`（墓碑） | `erased`（终态） | 先提交租户墓碑事务：清空 `file` 数据块，`apply` 严格只按墓碑 `file_ids` 将其中 `pending_deletion` 与 `replaced` 行全部置为 `erased`、`erased_by_seq = 墓碑 seq` → 锚点删除登记改 `executed` → 事务外异步执行：① 数据库残留清理 `purgeResidue`（含 `upload_ledger`，清死元组与统计）；② 对 `erased_by_seq > blob_purge_progress` 的 `fl_…` 依次调用 `BlobStore.purge`（先清暂存位再清绑定位），同时删除其 `blob_scrub_status` 行，全部完成后推进 `(c)` 类 `blob_purge_progress` |

### 4.3 崩溃恢复矩阵

| 崩溃点 | 磁盘 / SQL / 锚点残留状态 | 恢复行为与调用方体验 |
|---|---|---|
| 上传流中途断开或进程崩溃 | `BlobStore` 暂存位可能有半成品；`upload_ledger` 无记录或停在 `uploading` | 调用方收到错误或超时；`uploading` 超 TTL 后 GC 置 `expiring` 并 `purge` 后删行；不在 `upload_ledger` 且超安全窗（1h）的孤儿暂存对象由 `listStagedOlderThan` 核对后 `purge` |
| `putStaging` 落盘成功，SQL 置 `staged` 前崩溃 | 暂存对象完整存在，但 `upload_ledger` 仍为 `uploading` | 调用方未拿到 201 与 `fl_…`，重传生成新 `fl_…`；旧孤儿按上条清理 |
| `staged` 返回后调用方崩溃，从未发 `write` | `upload_ledger` 停在 `staged`，对象在暂存位 | 24h 后 GC 原子转 `expiring`、`purge` 并删行 |
| `promote` 已执行，但 `write` SQL 事务回滚或进程崩溃 | 对象已在绑定位置，但 `upload_ledger` 仍为 `staged`、日志无事件 | `write` 未提交，调用方收到失败可重试（`promote` 幂等）；若放弃，TTL 到期 GC 执行 `purge` 同时清暂存位与绑定位并删行 |
| `write` SQL 事务已提交，响应发回前崩溃 | 日志已记录 `source.recorded`，`upload_ledger` 行已删，`managed_files` 已为 `bound` | 调用方带同一幂等键（或 10 分钟窗口内相同请求）重发 → K13 直接回放原回执，**不因 `upload_ledger` 行已删而误拒** |
| 另一次不同写入试图绑定已 `bound` 的 `fl_…` | `upload_ledger` 无此行，`managed_files` 中已存在该 `fl_…` | 预检与条件 `DELETE` 均不通过；仅当 `managed_files.slot_id` 位于调用方可读取的 slot 范围内时才报 `400 invalid_argument`（`reason: "file_already_bound"`，提示同 slot 改用 `source_ref` 或重新上传）；范围外或已冻结/删除的 slot 一律报 `404 not_found`（`reason: "file"`），不暴露范围外存在性 |
| `deletion.executed` 墓碑提交后、物理 `purge` 完成前崩溃 | SQL 数据块已清空，`managed_files` 已为 `erased`，`blob_purge_progress` 尚未推进到该墓碑 | 服务重启或退避重试扫描 `managed_files WHERE state = 'erased' AND erased_by_seq > blob_purge_progress`，幂等重试 `BlobStore.purge` 并推进进度；`/health`、`saveslot status`、`doctor` 如实显示尚有待清原件 |
| 墓碑已执行并物理 `purge` 后，运维还原旧 SQL + 旧 `BlobStore` 备份（锚点未回滚） | 旧 SQL 里该源数据未删，旧对象存储里 `fl_…` 复活，锚点删除登记仍为 `executed` 且带 `file_ids` | 恢复流程先按既有删除登记表补落 SQL 墓碑，再强制对所有已执行登记项的 `file_ids`（含「恢复时不在日志里」的条目）调用 `BlobStore.purge`，全部完成后才对外服务 |
| 运维还原旧 SQL 备份（早于某文件上传）+ 较新的 `BlobStore` 备份（含该已绑定对象，从未删过） | `BlobStore` 绑定区存在日志与 `managed_files` 均未引用的未删对象 `fl_X`；锚点里也没有 `fl_X` 的删除登记 | 恢复流程在 SQL 补删完毕、对外服务之前，调用 `BlobStore.listBound`（无时间阈值，因租户此时未对外服务无并发写入）与 `managed_files` 比对，清扫所有未被 `managed_files` 引用的绑定孤儿；在线运行期 `saveslot doctor` 亦可通过 `listBound({ olderThanIso: now - 24h })` 巡检报告异常孤儿 |

---

## 5. 抽取、图片/文档元数据与确定性重放

### 5.1 契约证据形状与不可信边界

在 [`04-contract-types.md`](../../spec/04-contract-types.md) §2 新增 `ManagedFileSegment`：

```ts
interface FileLocator {
  page?: number | [number, number];               // PDF / 扫描件页码（从 1 起）
  section?: UntrustedText;                        // 章节或标题名（不可信文本）
  range?: {
    unit: "line" | "char" | "row" | "cell" | "ms";
    start: number | string;
    end?: number | string;
  };
}

interface ManagedFileSegment {
  kind: "file";
  file: FileId;                                   // 必填：来自 POST /v1/uploads 或通道 B 上传页的 fl_…
  name?: string;                                  // 可选：调用方给的展示文件名（省略时沿用 upload_ledger.name_hint 或省略）；不可信文本
  excerpt?: string;                               // 可选（强烈建议）：关键 OCR 原文或简短语义描述，≤ 32 KB；不可信文本
  locator?: FileLocator;                          // 可选：文档/表格/音频内轻量定位坐标
  level?: SourceLevel;                            // MCP 不暴露，规则同 TextSegment
  stated_at?: Instant;                            // 可选：原件内容的业务/陈述时刻
}
```

- **不可信边界（[`05-surfaces.md`](../../spec/05-surfaces.md) §5）**：`file_id`（`fl_…`）、`mime`（服务端按严格 ASCII `type/subtype` 嗅探）、`size`、`sha256`、`width`、`height`、`locator.page`、`locator.range.unit` 位于边界外；**`name`、`excerpt`、`locator.section`** 为自由文本，类型为 `UntrustedText`，渲染时放进不可信边界。
- **文档定位深度**：只做轻量坐标 `locator` + 关键句 `excerpt`（直接接入现有 `literal@1` 字面核对），**绝不在内核中建 PDF 全文切块或向量检索索引**。

### 5.2 图片处理与元数据分层

| 级别 | 字段 | 来源与落盘 | 说明 |
|---|---|---|---|
| **必须** | `mime`、`size`、`sha256`、`width`、`height` | 上传时服务端确定性提取并校验，绑定时写入事件 `file` 数据块并删除 `upload_ledger` 行 | 验真、排错、查看器渲染；隐私删除时随 `file` 块整块抹除 |
| **强烈建议** | `excerpt` | 写入前由多模态 Agent / Harness 提取的关键 OCR 原文或语义摘要 | 让纯文本 Agent 可检索、可复核，并让 `literal@1` 字面核对对图片证据生效 |
| **可选** | `name` | 调用方或上传头 `X-File-Name` 提示 | 仅作 UI 展示标签（截图常见 `image.png`，不可作语义依据） |
| **不拆存** | 原始 EXIF（GPS 经纬度、设备序列号） | 不拆进任何结构化块 | 原图字节逐字节保留在受隐私删除保护的 `BlobStore`（不暗改字节以保 `sha256` 一致）；去 EXIF 由客户端上传前自行决定 |

### 5.3 确定性重放、衍生品血缘与六种读取结果

- **K12 零模型、零读 Blob**：结构化数据重放、对拍（`log.reconcile`）与隐私删除重放**永远只读 SQL 日志，不访问 `BlobStore`，不重跑 OCR 或模型**。
- **衍生品血缘（防隐私删除漏删）**：
  - 查看器缩略图 / 转码严格属于 `(c)` 类可丢弃缓存，以 `fl_…` 为键，不进日志，源数据进入删除宽限期立即清除；
  - 保留的 OCR 文本直接作为同一源数据的 `excerpt`（或后续显式绑定到该 `source_seq` 级联范围的衍生块），**绝不能另建一条独立的 `tool_result` 源数据**，否则删除原图时 OCR 副本会残留。
- **读原件字节的六种明确结果**（`sources` `get` 附带 `file_status`，`/v1/sources/{id}/content` 按状态响应；**绝不混淆丢失、损坏、未随包导入与刻意删除**）：

  | `file_status` | 判定依据（`sources` `get` 不重读整份原件） | `/v1/sources/{id}/content` 响应与流式校验规则 |
  |---|---|---|
  | `available` | `managed_files` 为 `bound` + `import_bytes = expected`，`BlobStore.stat` 存在且大小与 `file.size` 一致，且 `blob_scrub_status` 未记损坏 | 发送 `200 OK`（HTTP/1.1 分块传输 `Transfer-Encoding: chunked`，HTTP/2 正常流式帧；附期望摘要头 `X-Saveslot-Sha256`），边流式发送边算 `sha256`；校验一致后才发结束块 `0\r\n\r\n`（HTTP/2 发 `END_STREAM`）正常收尾 |
  | `pending_deletion` | `managed_files.state = pending_deletion` | `404 not_found`（`reason: "source"`），立刻切断访问并清缩略图 |
  | `erased` | `managed_files.state = erased`（仅对有权限看该 slot 的调用方返回；范围外照旧 `404 not_found`） | **`410 file_erased`**（明确独立错误码，纳入 [`05-surfaces.md`](../../spec/05-surfaces.md) §14 的 410 行） |
  | `bytes_not_included` | `managed_files` 为 `bound` + `import_bytes = omitted`（由 `tenant.imported` 决定） | `404 not_found`（`reason: "file_bytes_not_included"`），与删除和损坏明确区分 |
  | `missing` | `managed_files` 为 `bound` + `import_bytes = expected`，但 `BlobStore.stat` / `open` 返回 `null` | **发送 200 之前即可检出** → 立即返回 `500 internal`（带 `incident` 编号），服务日志记 `blob_missing`，`saveslot doctor` 报故障 |
  | `corrupt` | `BlobStore.stat` / `open` 大小与 `file.size` 不符，或此前流式读 / `doctor` 巡检已记入 `blob_scrub_status` | **大小不符或已有巡检记录**：发 200 前即返回 `500 internal`（`incident`）并记 `blob_corrupt`；**流式读到末尾才发现 `sha256` 不符**：**HTTP/1.1 绝不发分块结束块 `0\r\n\r\n` 并强制重置连接，HTTP/2 绝不发 `END_STREAM` 并发送 `RST_STREAM`（如 `INTERNAL_ERROR`）**，让客户端收到流中止错误而非合法文件，写服务日志 `blob_corrupt` 并登记到 `blob_scrub_status`，使后续 `sources.get` 与 `saveslot doctor` 明确报告 `corrupt` |

  > 说明：`sources.get` 只查 `managed_files`、`BlobStore.stat`（轻量元数据检查）与 `blob_scrub_status`，不做整文件哈希重算；全量字节完整性巡检由 `saveslot doctor --verify-blobs`（及 `log.verify --blobs`）流式完成并刷新 `blob_scrub_status`。

---

## 6. 删除、物理抹除、锚点登记与备份恢复

1. **删除范围与隐私不变量（[`09-event-format.md`](../../spec/09-event-format.md) §9）**：
   - 绑定提交时已删除 `upload_ledger` 对应行，且 `upload_ledger` 纳入数据库残留清理表清单（`purgeResidue` 固定表列表），确保删除后旧死元组、统计信息与 WAL 不留 `name_hint`、`mime`、`size`、`sha256`、`width`、`height`。
   - `deletion.executed` 墓碑清空 `source.recorded` 的 `file` 数据块与 `stated_at` 数据块后，全库检索不到文件名、`mime`、`size`、`sha256`、宽高、`excerpt`、`locator`；
   - 元数据块仅保留不透明 `fl_…`（供 `deletion.confirmed` / `deletion.executed` 的可选 `file_ids` 元数据块、`managed_files` 与锚点登记使用，**绝不保留内容哈希 `sha256`**）。
2. **异步物理抹除与可观测性（复用 `residue_progress` 模式）**：
   - 借鉴 [`02-architecture.md`](../../spec/02-architecture.md) §7「物理删除按时执行」与 [`residue-cleanup-managed-postgres.md`](residue-cleanup-managed-postgres.md)：SQL 墓碑提交且锚点改 `executed` 后，后台物理清理器读取 `managed_files WHERE state = 'erased' AND erased_by_seq > blob_purge_progress`，依次调用 `BlobStore.purge(tenant_id, file_id)`（先清暂存位再清绑定位，并要求适配器同时清除**对象存储版本控制的历史版本、未完成分片与临时文件**），每个 `fl_…` 清理成功后同步删除其在 `blob_scrub_status` 中的记录（不让巡检状态比文件本身活得更久），全部完成后推进 `blob_purge_progress`；
   - 清理失败不回滚已提交的 SQL 墓碑，按指数退避重试（初值 1 分钟、加倍、上限 1 小时），并在 `/health`、`saveslot status`、`saveslot doctor` 暴露落后自哪条墓碑、待清理数与失败原因（只报不透明 `fl_…` 与错误类别，不报内容）。
3. **整 slot 删除联动**：
   - 整个 slot 的删除确认（`deletion.confirmed`，`target.kind: "slot"`）前，先在单一张锚点删除登记项写入 `intent`（带该 `slot_id` **全部非 `erased`** 的 `file_ids`，含 `replaced` 供恢复补删，不含已 `erased` 行；确认起 slot 冻结不会新增文件），确认事件带同一份可选元数据块 `file_ids`；同事务 `apply` 严格只按 `file_ids` 将其中 **`bound`** 行置为 `pending_deletion`（`replaced` 行保持 `replaced`，已 `erased` 行不受触碰；该 slot 下载全部 404）。若撤回，仅将 `file_ids` 中 `pending_deletion` 行恢复为 `bound`。
   - 墓碑执行时，整 slot 墓碑（`deletion.executed`）照抄确认事件的 `file_ids` 元数据块（满足 [`delete-a-slot-with-its-records.md`](delete-a-slot-with-its-records.md) 第 6 条重放「只核对链、不落账」时仅凭墓碑元数据即可重建 `managed_files` 的 `erased` 记录与锚点登记），并将 `file_ids` 中全部 `pending_deletion` 与 `replaced` 行置为 `erased`，随后后台按 `blob_purge_progress` 逐一物理抹除并清掉对应的 `blob_scrub_status` 行。
4. **复用单一张锚点删除登记与备份恢复防复活**：
   - **不另建第二张锚点表**：直接在既有锚点删除登记项 `DeletionEntry`（[`02-architecture.md`](../../spec/02-architecture.md) §8「锚点存储」、[`03-data-model/03-deletion.md`](../../spec/03-data-model/03-deletion.md)「删除登记」）增加可选字段 **`file_ids?: FileId[]`**（仅含不透明 `fl_…`，不涉及托管文件时省略）。
   - **写序与对账表 100% 沿用现有规定**：
     - 确认前先写 `intent`（带齐 `file_ids`）→ 提交租户事务 → 登记改 `pending`；撤回先提交租户事务 → 登记改 `cancelled`；执行先提交墓碑事务 → 登记改 `executed`。
     - 正常打开对账补登记与导入后由日志重建登记时，`file_ids` 直接从对应删除确认/墓碑事件的 `file_ids` 元数据块抄回（绝不依赖已被清空的数据块）。
   - **恢复流程防复活（两类错位备份全覆盖）**：
     1. **旧 SQL + 旧 `BlobStore`（或单回滚 `BlobStore`）**：按既有恢复对照表补落 SQL 删除确认/墓碑后，对锚点中**每一条终态为 `executed` 的删除登记项（包括「恢复时不在日志里」的条目，即 SQL 备份早于上传但对象备份含该已删文件的情形）**，强制对其 `file_ids` 调用 `BlobStore.purge`；任何一次 `purge` 未完成之前**不对外服务**（同 `02-architecture.md` §7 恢复补删边界）。
     2. **旧 SQL（早于某次未删除的上传）+ 较新的 `BlobStore` 备份**：SQL 补删与上述 `file_ids` 抹除完成后、对外服务之前，调用 `BlobStore.listBound(tenantId, {})`（此时租户离线无并发写入），将不在 `managed_files` 中的所有绑定对象视作回滚时间线的孤儿并全部 `BlobStore.purge`。
   - **维持现有边界并如实披露**：用户此前导出的本地归档包、以及连同锚点存储一起被系统快照（如 Time Machine）整体回滚的副本，不由 saveslot 控制，删除回执与文档照旧写明。

---

## 7. 导出、导入与历史/缺字节补传

### 7.1 两档导出与一致边界

| 模式 | 格式与内容 | 适用场景 | 导入后的原件状态 |
|---|---|---|---|
| **仅日志导出（默认）** | 既有 NDJSON（[`09-event-format.md`](../../spec/09-event-format.md) §8） | 快速迁移结构化账本与完整历史重放 | `tenant.imported` 记下 `export.files: "omitted"`；`apply` 将导入日志中**全部非 `erased` 状态**（含 `bound`、`pending_deletion`、`replaced`）的 `managed_files` 行之 `import_bytes` 置为 `omitted`（确保带 `include_pending_deletion` 导出的待删行若后续撤回删除，仍为 `bytes_not_included` 而非误报 500 `missing`）；导入后新上传的文件照常为 `expected` |
| **完整证据归档（`--include-files`）** | 外层流式归档容器 `saveslot_bundle: 1`（标准 POSIX ustar `.tar`，CLI 可再包一层 age 加密）：依次含 `log.ndjson` → `blobs/<fl_…>` → 末尾 `blobs/manifest.json` | 完整带走业务状态 + 可校验原件字节 | 逐字节核对 `sha256` 导入至 `BlobStore`，`tenant.imported` 记 `export.files: "included"`（或含跳过项时 `"partial"` + `omitted_files`，对列表中所有非 `erased` 行适用同一 `omitted` 规则），完整恢复业务状态与原件字节 |

**归档包关键规则（解决流式校验与半成品问题）：**

- **一致边界**：`log.ndjson` 清单先定下 `upto` 与 `upto_hash`；只打包在 `seq <= upto` 处于活跃 `bound` 态的 `fl_…`（被 `source.file_attached` 取代的旧 `fl_…` 与已 `erased` 的不打包）。
- **宽限期内待删原件**：当 `pending_deletions: "placeholder"`（默认）时，待删源数据的 `file` 块已写成占位，其原件字节**绝不打进归档包**，在末尾 `blobs/manifest.json` 记为 `state: "pending_deletion"`；仅在用户会话显式要求 `include_pending_deletion` 时打包字节。此前已由仅日志导入、本地本就没有字节（`import_bytes: "omitted"`）的条目，在 `blobs/manifest.json` 记为 `state: "bytes_not_included"`，不视作导出故障。
- **`blobs/manifest.json` 放包尾以支持单遍流式校验与中止**：
  - **默认模式（不带 `--allow-missing-blobs`）**：导出边把每个 `blobs/<fl_…>` 写入 tar 流边算 `sha256` 并与事件 `file.sha256` 比对。遇到缺失或流尾哈希不符时：**本机写文件**直接中止并删除 `.partial` 半成品；**HTTP 流式导出**立即中止连接，**绝不写出包尾 `blobs/manifest.json`（HTTP/1.1 不发分块结束块 `0\r\n\r\n` 并重置连接；HTTP/2 不发 `END_STREAM` 并发送 `RST_STREAM`）**（同 `02-architecture.md` §8「导出不占着租户」），服务日志记 `blob_missing` / `blob_corrupt` 并登记 `blob_scrub_status`。接收端只要未读到完整包尾 `blobs/manifest.json` 即一律判定导出残缺失败，绝不产出静默损坏的包。
  - **显式 `--allow-missing-blobs` 模式**：缺失的对象跳过并在包尾 `blobs/manifest.json` 标 `state: "missing"`；若某对象在流式写出末尾才发现 `sha256` 不符，包尾 `blobs/manifest.json` 将该项标为 `state: "corrupt"`（导入时严禁落入有效原件，改记入 `tenant.imported` 的 `omitted_files`，在目标租户呈 `bytes_not_included`）。
- **导入失败与重入**：沿用 [`02-architecture.md`](../../spec/02-architecture.md) §8 导入 6 步与锚点 `importing` 标记——导入必须读到完整 `blobs/manifest.json` 才视为包完整；先将归档包里的原件流式落入 `BlobStore` 导入暂存区并逐一校验 `sha256` 与事件 `file.sha256` 一致，再重放 SQL 到暂存租户存储（在 `tenant.imported` 记下 `export.files` 与可选 `omitted_files`）；第 ⑤ 步换入前将暂存原件批量 `promote` 到目标租户位；中途崩溃重入时，目标仍为空则清掉导入暂存原件与暂存库，已换入则继续完成锚点重建。

### 7.2 历史 `file_ref` 与导入缺字节文件的统一补传（`source.file_attached`）

- **只追加，不改写旧事件**：同一套 `sources.attach` 与头事件 `source.file_attached` 同时服务两类场景——① 为历史外部引用 `file_ref` 首次补传原件；② 为仅日志导入后处于 `bytes_not_included`（`import_bytes: "omitted"`）的托管 `file` 源数据事后补回原件字节：
  1. 调用方先经 `POST /v1/uploads`（或通道 B）上传原件拿到新暂存 `fl_new`（若用户手头有完整归档包，CLI 可提供批量辅助命令 `saveslot source attach-bundle <bundle.tar>` 逐个核验、上传并调用同一契约操作）；
  2. 调用 `sources.attach({ source: s_id, file: fl_new })`（所需 scope：`saveslot.write`，且 `s_id` 所在 slot 可见）；
  3. 服务端在 `promote` 之前无锁预检：`upload_ledger` 归属当前主体且为有效 `staged`；`s_id` 为当前 slot 内未删、未待删的源数据，且属于「尚未绑定托管原件的 `file_ref`」或「`managed_files` 为 `bound` 且 `import_bytes = "omitted"` 的托管 `file`」（否则报 `400 invalid_argument` / `file_not_attachable`）；且服务端在 `upload_ledger` 算出的 `sha256` 与 `size` **与原 `source.recorded` 的 `file` 块逐字节一致**（不一致报 `400 invalid_argument` / `file_hash_mismatch`）；
  4. `promote(tenant, fl_new)` 后进入串行写事务（与 `deletion.confirmed` 共用同一把租户写锁），**在写锁下必须复检**：① 目标 `s_id` 及其所在 `slot` 仍未删除、未冻结且未处于删除宽限期；② `managed_files` 仍保持预检时的前置状态（仍为未绑定 `file_ref`，或仍为 `bound` + `import_bytes = "omitted"` 且 `replaces_file_id` 一致）；③ 条件执行 `DELETE FROM upload_ledger WHERE file_id = $1 AND actor_allowed AND state = 'staged' AND expires_at >= $now` 命中 1 行且 `sha256`、`size` 仍匹配。若期间并发提交了 `deletion.confirmed`（逐条或整 slot）或另一条 `sources.attach`，则整事务回滚并拒绝（整 slot 冻结/已删按既有规则报 `404 not_found` / `source`，其余报 `400 invalid_argument` / `file_not_attachable`），`upload_ledger` 行保持原样交由 TTL GC 经 `BlobStore.purge` 同时清掉暂存位与绑定位。复检全部通过后，同事务追加头事件 **`source.file_attached`**（带 `ctx` 与幂等块；元数据块 `target: { source_seq, source_id, file_id: fl_new, replaces_file_id? }`；无用户内容数据块）；`apply` 若见 `replaces_file_id` 则将旧 `fl_old` 标为 `replaced`，并为 `fl_new` 插入 `managed_files(state='bound', import_bytes='expected')`。
- **补传之后的语义**：
  - 每次 `fl_…` 严格一次写入、不可变；补传后 `import_bytes` 经事件确定性转为 `expected`，此后若磁盘丢失该原件将正常触发 `missing`（500 故障与 `doctor` 告警），且 `log.reconcile` 与再次重放完全一致；
  - 针对 `s_id` 的隐私删除同时覆盖原 `file` 数据块以及 `s_id` 关联的全部 `fl_…` 物理抹除。

---

## 8. 端到端推演：一张小票的完整生命周期

按 #53 要求，用一张 54 元午餐小票照片完整走一遍全部边界场景：

1. **同一字节进入两个 slot**：用户将小票照片 `receipt.jpg` 分别上传到 `ledger` 与 `tax`。
   - `ledger` 侧上传得 `fl_A` → 多模态 Agent 抽取 `amount: 54 CNY, date: 2026-11-10, category: "餐饮"`，把小票关键 OCR 行写进 `file.excerpt`（**不额外建 `tool_result` 源数据**），写入 `ledger.expenses` 行 `r_1`，产生源数据 `s_1`（`kind: "file"`，`target.file_id: "fl_A"`）；同事务删除 `upload_ledger(fl_A)` 行并写入 `managed_files(fl_A, bound, expected)`。查看界面按需生成缩略图缓存 `thumb(fl_A)`（`(c)` 类）。
   - `tax` 侧独立上传同一张图得 `fl_B` → 写入 `tax.deductions` 行 `r_9`，产生源数据 `s_2`（`target.file_id: "fl_B"`）。`fl_A` 与 `fl_B` 在 `BlobStore` 各自独立，无跨 slot 共享。
2. **独立证据纠错**：用户之后说"这笔其实算商务招待，不是普通餐饮"；Agent 以 `user_message`（`s_3`）对 `r_1.category` 发起 `intent: correct` 写入。此时 `r_1` 的 `date`、`amount` 由 `s_1` 支撑，`category` 由 `s_3` 独立支撑。
3. **途中崩溃核验**：
   - 若 `fl_A` 上传完成但 `write` 前崩溃 → 24h 后 GC 原子转 `expiring`、`purge` 并删行，`ledger` 干净；
   - 若 `write` 提交后回执丢失 → 重发带同一幂等键直接回放 `r_1` 回执，不因 `upload_ledger` 行已删而误拒。
4. **隐私删除 `s_1`（明确删除选择范围）**：用户发起对 `s_1` 的隐私删除。
   - **删除选择什么、不删什么**：删除目标是 `s_1`（不是整张小票记录，也不跨 slot）。`ledger` 的 `r_1` 因必填字段 `date`/`amount` 仅由 `s_1` 支撑而在重放中整行删除（若表允许这些字段为空，则仅由 `s_3` 独立支撑的 `category` 会保留下来）；**`tax` 中的 `s_2` 与 `fl_B` 完全不受影响**。
   - **确认与宽限期**：先写锚点删除登记 `intent`（带 `file_ids: ["fl_A"]`）→ 提交 `deletion.confirmed`（`file_ids` 元数据块带 `["fl_A"]`，`managed_files(fl_A)` 变 `pending_deletion`）→ 锚点改 `pending`。`GET /v1/sources/s_1/content` 立即返回 `404 not_found`（`source`），`thumb(fl_A)` 立刻清除；`s_1` 的 `file.excerpt` 同步不可读，无残留 `tool_result`。若此时撤回（`deletion.cancelled`），`r_1` 与 `fl_A` 访问立即恢复。
   - **到期执行墓碑**：提交 `deletion.executed` 清空 `s_1` 的 `file` 块（`name`/`mime`/`size`/`sha256`/`width`/`height`/`excerpt`/`locator` 全抹除），`managed_files(fl_A)` 变 `erased` → 锚点删除登记改 `executed` → 异步执行 `purgeResidue`（含 `upload_ledger`）与 `BlobStore.purge(fl_A)`（清对象版本与临时文件）并推进 `(c)` 类 `blob_purge_progress`。此后请求 `GET /v1/sources/s_1/content` 返回 **`410 file_erased`**。
5. **缺失 / 损坏 Blob vs 刻意删除**：假如磁盘故障导致 `tax` 里的 `fl_B` 物理文件丢失或被篡改 1 字节，`tax.deductions` 的结构化行 `r_9` 照常可读、可重放、可对拍；缺失时下载在发 200 前即返回 `500 internal`（`blob_missing`）；篡改字节若大小不变则在流尾校验不符时强制中止连接不发结束块，登记 `blob_scrub_status` 后 `sources.get` 与 `saveslot doctor` 报 `corrupt`，绝不伪装成 `erased`。
6. **导出、导入缺字节与旧备份恢复**：
   - 仅日志导出导入到新租户 → `tenant.imported` 记 `export.files: "omitted"`，`r_9` 完整重建，读 `s_2/content` 返回 `404 file_bytes_not_included`；之后若用户补传原图经 `sources.attach` 核对 `sha256` 一致并落 `source.file_attached`，即恢复为 `available`；
   - 在 `s_1` 宽限期内导出归档包（默认 `placeholder`）→ `fl_A` 字节不进包，包尾 `blobs/manifest.json` 记 `pending_deletion`；
   - `s_1` 到期物理删除后，若运维把旧 SQL 备份与旧 `BlobStore` 备份一起还原（锚点未回滚）→ 恢复流程先按单一张锚点删除登记补落 `s_1` 墓碑并强制对 `fl_A` 执行 `BlobStore.purge`，再扫除旧 SQL 未引用的绑定孤儿，全部完成后才对外服务，`fl_A` 绝不复活。

---

## 9. 格式版本、锚点版本、导出格式与升级路径

参照 [`02-architecture.md`](../../spec/02-architecture.md) §8「格式版本、导出、导入与恢复」与 [`delete-a-slot-with-its-records.md`](delete-a-slot-with-its-records.md) 第 5 条，把旧版本挡在外面的是**存储格式号（与控制面/锚点格式号）**，不是事件的 `v`（由于 0.5.0 已规划占用事件格式版本 3 与租户存储格式 7，下文统一以相对前序发布版的步进记号表述，在落地发布版时钉死具体编号）：

1. **事件格式版本（[`09-event-format.md`](../../spec/09-event-format.md) §1.7）**：
   - 在引入托管文件的发布版前序最高事件格式版本上步进 1，记为版本 **`E`**，包含五处新形状（均只用 09 §1.6 允许的新类型、新可选键与新 path；不涉及托管文件的旧事件照旧写原 `v`、字节不变）：
     - `source.recorded` `v` 在前序最高版本上加 1：支持 `kind: "file"`、`target.file_id` 与 `file` 块可选键 `width`、`height`、`locator`；
     - `source.file_attached`（新头事件类型，首个 `v = E`，按 09 §1.6 规则）；
     - `tenant.imported` `v` 在前序最高版本上加 1：`export` 元数据块增可选键 `files`（`"included" | "omitted" | "partial"`），增可选元数据块 `omitted_files`（`FileId[]`）；
     - `deletion.confirmed` 与 `deletion.executed` 各自 `v` 在前序最高版本上加 1：增可选元数据块 `file_ids`（`FileId[]`，仅在涉及托管文件时写出）。
   - 纯日志 NDJSON 导出清单的 `event_format` 照旧取文件内覆盖最高事件版本；不含托管文件事件的导出仍写旧版本号，旧内核照常可读。
2. **租户存储格式步进与从前序版本的升级步骤（`N → N + 1`）**：
   - 并入发布本功能版本唯一一次租户存储格式步进（记前序版本格式为 `N`，本版升至 `N + 1`）。
   - **升级步骤（单事务、纯加法、`O(1)` 瞬时完成，合 `02-architecture.md` §8「步骤只做加法」）**：
     1. 建 `(b)` 类表 `managed_files` 及其索引 `(slot_id, state)`、`(source_seq)`——初始为空（前序版本存储不含 `kind: "file"` 或 `source.file_attached` 事件，无需扫日志回填）；
     2. 建 `(c)` 类表 `upload_ledger` 及索引 `(state, expires_at)`——初始为空；
     3. 建 `(c)` 类表 `blob_purge_progress` 与 `blob_scrub_status`——初始为空；
     4. 最后一条语句将 `meta` 的 `storage_format` 从 `N` 改为 `N + 1`。
   - **旧版本拒绝路径**：本机模式与服务器模式的前序版本打开已升级存储时均在格式核对上以 `format_too_new`（服务器旧进程事务核对回 `unavailable`）干净拒绝，绝不进入重放半路失败；升级后不可退回旧版（本机模式遵循既有升级前自动备份规则，并新增 `packages/test-backend/fixtures/storage-format/<N+1>/` 格式样本）。
3. **锚点存储与控制面库格式步进（服务器模式全部停下升级）**：
   - **本机 `control/anchor.json`**：在前序锚点格式号上步进 1（在既有删除登记项 `DeletionEntry` 允许可选 `file_ids?: FileId[]`）。旧版本读到新锚点格式号或不认识的登记项字段时按既定规则报锚点损坏拒绝，不改任何东西。
   - **服务器模式控制面库（两组表各步进 1，合 `02-architecture.md` §8「控制面库的升级」）**：
     - **`control` 表组**（控制面格式号步进 1）：为 `anchor_deletions` 新增可空列 `file_ids`；
     - **远程授权 `oauth` 表组**（`oauth_format` 步进 1，与现有 `confirmations` 同组；0.6.0 的重新验证已取 5 → 6，这里是其后的一步 6 → 7）：新增通道 B 一次性上传页令牌表 `upload_page_tokens`。
     - 按 `02-architecture.md` §8「每个版本的升级方式」，凡改动控制面库任何表组格式的版本均为**全部停下升级**（`stop-all`），旧服务进程不会与新进程并存，因此新事件形状的**读与写可在同一发布版内一并发布**，无需拆两版滚动（满足 [`server-more-than-one-process.md`](server-more-than-one-process.md) 第 8 条例外）。
4. **带原件归档包导出格式（`saveslot_bundle: 1`）**：
   - 不改动既有纯日志 NDJSON 的 `saveslot_export`（仍为 `1` 或带 `slot_deletions` 的 `2`）；
   - 新增外层流式归档包格式 `saveslot_bundle: 1`（POSIX ustar `.tar`，可选外包 age 加密），固定顺序 `log.ndjson` → `blobs/<fl_…>` → 包尾 `blobs/manifest.json`（含 `saveslot_bundle: 1`、`tenant_id`、`upto`、`upto_hash` 与逐文件 `files[]` 清单）。旧内核不认 `.tar` 外层归档，导入即报 `unsupported_format`。

---

## 10. 对内核不变量（K1–K14）、契约与事件格式的影响评审

| 项 | 是否改动 | 影响说明 |
|---|---|---|
| **K1** | 不变 | 事件头仍不含任何用户内容、哈希或文件名；`fl_…` 是不透明元数据，`file` 数据块由墓碑整块清空 |
| **K3** | 严格保持 | `managed_files` 仅由 `apply` 维护且只存日志决定的状态；物理清理进度（`blob_purge_progress`）与巡检状态（`blob_scrub_status`）归 `(c)` 类，与 `residue_progress` 同构；`BlobStore` 的暂存写入在 `write` 之前、物理抹除在墓碑提交之后异步执行 |
| **K4** | 增强 | 托管原件成为一等源数据，提供可校验的原始证据字节 |
| **K10** | 明确口径 | 经 `sources` 下载原件内容（`GET /v1/sources/{id}/content`）记入 `read_log`（记 `source_id`，不记字节与哈希）；暂存上传 `POST /v1/uploads` 是写入准备，不记读取记录 |
| **K11** | 延伸至伴随存储 | 隐私删除级联延伸至 `BlobStore` 物理对象、对象版本、缩略图缓存、`upload_ledger` 残留清理，以及单一张锚点删除登记 `DeletionEntry.file_ids` 恢复补删；导出副本与连同锚点一起回滚的系统快照维持现有边界 |
| **K12** | 明确分层 | `(b)` 类结构化状态（含 `managed_files`）重放 100% 只依赖 `(a)` SQL 日志，绝不读 `BlobStore`、绝不调模型；已绑定原件字节为日志外不可重算的伴随事实字节，暂存上传、缩略图与清理/巡检进度为 `(c)` 本地运行状态 |
| **事件格式** | 新增版本 `E` | 见第 9 节 1（`source.recorded` 新 `v`、`source.file_attached`、`tenant.imported` 新 `v`、`deletion.confirmed` / `deletion.executed` 新 `v`；同步修齐 `file_ref.sha256` 必填） |

**新增契约错误码与原因码完整定义（同步写入 [`04-contract.md`](../../spec/04-contract.md)、[`04-contract-types.md`](../../spec/04-contract-types.md) 与 [`05-surfaces.md`](../../spec/05-surfaces.md) §14）：**

| code | HTTP 状态码 | `reason`（或情形） | 含义 |
|---|---|---|---|
| `file_erased`（新增） | **410** | — | 源数据的托管原件已随隐私删除墓碑物理抹除（仅对有权查看该 slot 的调用方返回；范围外 slot 照旧 `404 not_found`） |
| `too_large`（已有） | 413 | `file`（附 `limit_bytes`） | 上传二进制流超出单文件体积上限（默认 25 MiB） |
| `invalid_argument`（已有） | 400 | `malformed` | 0 字节空上传、不合规的 `X-File-Name` 编码、或非法 `FileId` / `locator` |
| `invalid_argument`（已有） | 400 | `file_already_bound` | 传入的 `fl_…` 已被另一条写入绑定且其所在 slot 位于当前调用方可读范围内（范围外或已删 slot 报 `404 not_found` / `file`，防存在性探测） |
| `invalid_argument`（已有） | 400 | `file_hash_mismatch` | `sources.attach` 传入的暂存文件 `sha256` 或 `size` 与原 `source.recorded` 的 `file` 块不一致 |
| `invalid_argument`（已有） | 400 | `file_not_attachable` | `sources.attach` 的目标源数据不是可补传对象（非 `file_ref` 且非 `bytes_not_included` 状态的托管 `file`，或已有活跃原件、处于删除宽限期或已物理抹除） |
| `not_found`（已有） | 404 | `file` | 传入的 `fl_…` 不存在、尚在 `uploading`、已过期进入 GC、归属其他主体，或已绑定到当前调用方不可读的 slot（防跨主体与跨 slot 探测） |
| `not_found`（已有） | 404 | `file_bytes_not_included` | 目标源数据由不含文件字节的导出导入，本地 `BlobStore` 从未携带其字节（与 `missing` 和 `file_erased` 区分） |
| `unavailable`（已有） | 503 | `blob_store_not_configured` | 当前实例未配置或未启用 `BlobStore`，无法执行托管文件上传或下载 |

---

## 11. 不在这份决定里

- 本决定稿不附带代码实现（上传端点、具体对象存储厂商选型与适配器、媒体转码 worker 均留给后续实现 issue）。
- 业务级 `file` 字段类型（把文档作为可变业务列跟踪）。
- 跨节点文件同步、跨租户或全局内容去重。
- 重放期间重跑 OCR/模型、永久内容哈希黑名单、或承诺删除用户已带出到 saveslot 外部的副本。
- 长期冷文件分层归档策略与云端存储计费配额细则（计费配额衔接 `#55`）。

---

## 12. 怎么验

- **状态机、预检、通道 B 与崩溃恢复**：覆盖第 4.3 节全部 9 个崩溃与错位备份场景；验证非上传者持有他人的 `fl_…` 尝试绑定时在 `promote` 之前即被拒绝（`404 not_found` / `file`，暂存对象未被挪动）；验证绑定后 `upload_ledger` 行已被删除且 K13 幂等重放不误拒；验证绑定与 GC 并发零竞态，以及 `BlobStore.purge` 先清暂存位再清绑定位与并发 `promote` 无孤儿残留；验证通道 B 一次性上传页由连接实例 A 签发后，用户浏览器上传完成，连接实例 A 经 `GET /v1/upload-sessions/{token_id}` 取回 `fl_…` 并成功绑定，连接实例 B 查该会话或绑定均报 `404 not_found`。
- **权限、防存在性探测与去重隔离**：限定 slot 范围的连接实例无法下载范围外原件（`404 not_found`）；范围外已删原件仍报 `404 not_found` 而非 `410 file_erased`；尝试绑定已属于范围外 slot 的 `fl_…` 报 `404 not_found`（`file`）而非 `400 file_already_bound`（仅可读 slot 内已绑定报 `400 file_already_bound`）；同一字节上传两个 slot 后删除其一，另一 slot 原件完整性校验照常通过。
- **重放、对拍、`replaced` 生命周期与删除不变性**：清空或断连 `BlobStore` 后，从空 SQL 存储重放日志与 `log.reconcile`（含 `managed_files`）逐行通过；验证经 `source.file_attached` 产生 `replaced` 行后，执行 `deletion.confirmed` + `deletion.cancelled` 仅恢复 `bound` 行而不把 `replaced` 误复活为第二个 `bound`（整 slot 确认与撤回同样不碰已 `erased` 行），直到 `deletion.executed` 才将 `file_ids` 中的 `pending_deletion` 与 `replaced` 一并转 `erased`；后台 `BlobStore.purge` 推进 `blob_purge_progress` 并删除对应 `blob_scrub_status` 行而不改 `managed_files`，丢失 `blob_purge_progress` 后重跑幂等补删；隐私删除确认后原件立即 404 且缩略图失效；到期执行后 `file` 数据块全清、`purgeResidue`（含 `upload_ledger`）后全库文件搜不到文件名与 `sha256`、`BlobStore` 对象被物理移除、下载返回 `410 file_erased`。
- **锚点单表与两类错位备份恢复**：确认删除、撤回、到期执行按既有删除登记写序通过全表对账；恢复旧 SQL + 旧 `BlobStore` 后锚点中全部已执行 `file_ids`（含 `replaced` 与「恢复时不在日志里」项）均被补删；恢复早于上传的旧 SQL + 较新 `BlobStore` 备份后，恢复流程清扫未引用绑定孤儿后才对外服务。
- **六种读取状态与流式损坏处理**：人工删掉未删原件在发 200 前即报 `500 internal`（`blob_missing`）；篡改字节保持原长时，流式下载不发结束块（HTTP/1.1 重置连接、HTTP/2 `RST_STREAM`）、登记 `blob_scrub_status`，随后 `sources.get` 与 `saveslot doctor` 报 `corrupt`；`export --include-files` 遇损坏默认中止且不写出包尾 `blobs/manifest.json`（本地删 `.partial`）。
- **导出/导入与统一补传**：仅日志导出（含带 `include_pending_deletion` 的导出）导入后 `tenant.imported` 记 `export.files: "omitted"`，所有非 `erased` 行的 `managed_files.import_bytes` 均为 `omitted`（撤回待删项后仍返回 `404 file_bytes_not_included`，不误报 `500 missing`、`doctor` 不报警），再次导出重放保持一致；经 `sources.attach` 补传后追记 `source.file_attached` 并转 `expected`，此后删盘触发 `500 missing`；对旧 `file_ref` 补传哈希匹配成功、不匹配报 `file_hash_mismatch`、不可补传报 `file_not_attachable`；构造 `sources.attach` 在 `promote` 之后、进入串行写事务之前并发提交 `deletion.confirmed`（逐条删除与整 slot 删除两种情形），验证写锁下复检拒绝绑定（分别报 `file_not_attachable` / `not_found`），不产生落在 `file_ids` 之外的孤儿 `bound` 行，且已 `promote` 的对象由 TTL GC 彻底清扫。
- **格式版本与升级**：从前序发布版格式样本原地升级至新格式 `O(1)` 完成、与空库重放逐行一致；旧版本打开新格式存储、新格式 `anchor.json` 以及新 `control` / `oauth` 控制面表组均干净拒绝；`X-File-Name` 接受 RFC 8187 编码并拒绝裸 UTF-8 与路径分隔符；`schema_draft` 拒绝 `blob` / `bytea` 字段类型。

---

## 13. 分步交付

1. **PR 1（本决定稿）**：评审定稿后，立即在两版规格与讲解中落地现有澄清（修齐 `file_ref.sha256` 必填矛盾，修正"引用结构不变"口径，记录 K12 伴随证据存储边界；完成这些后再按 `#53` 验收项推进关闭）。
2. **PR 2（`BlobStore` 端口 + 本机目录实现 + 暂存上传与 GC）**：实现 `BlobStore` 端口、本机文件适配器、`upload_ledger`、`POST /v1/uploads`（含 RFC 8187 `X-File-Name`）与 `saveslot source upload`（暂不开放写入绑定，单独验崩溃与 GC）。
3. **PR 3（格式升级 + 事件格式 + 写入绑定 + 流式下载 + 隐私删除与单表锚点防复活）**：实现前序版本到本版的存储格式升级、`source.recorded` 新 `v`、`kind: "file"`、`managed_files`、`blob_purge_progress`、`blob_scrub_status`、`GET /v1/sources/{id}/content`（含 `410 file_erased` 与流尾损坏中止）、`DeletionEntry.file_ids` 与两类错位备份恢复补删，以及全部小票端到端测试。
4. **PR 4（`saveslot_bundle: 1` 归档包 + `source.file_attached` 统一补传 + 通道 B 上传页与状态取回 + 对象存储适配器）**：实现 `--include-files` 归档包导出/导入、`tenant.imported` 新 `v`、`sources.attach`、绑定连接实例的一次性上传页与 `GET /v1/upload-sessions/{token_id}` 状态取回，以及 S3 兼容对象存储适配器。
