# 决定：托管文件存储的生命周期（`#53`）

> 待审。改动面（设计定稿，本决定不直接实现文件存储，实现按第 12 节分批落地于 0.7.0）：
> - **核心原则与边界**：**禁止在 PostgreSQL 租户库中引入 `blob` / `bytea` 业务字段或将原始文件字节写入事件日志**；原始字节始终存放在可替换的伴随存储端口 `BlobStore`（本机目录 / 对象存储），SQL 与日志只保存不透明逻辑标识 `FileId`（`fl_…`）与可删除元数据（第 1–2 节）。
> - **内核不变量（K1、K3、K4、K10、K11、K12）**：结构化 `(b)` 状态重放完全不依赖 `BlobStore` 可用性，也不调用 OCR/模型（K12）；伴随原件字节归类为不可重算的证据字节，暂存上传与缩略图归入 `(c)` 类本地运行状态；K11 延伸至 `BlobStore` 异步物理抹除与锚点防复活（第 9 节）。
> - **事件格式**：`source.recorded` 抬升 `v` 以支持新证据种类 `file`（`target` 元数据块增 `file_id`，`file` 数据块增可选 `width`、`height`、`locator`）；新增头事件 `source.file_attached`（第一个 `v` 取引入它的 `event_format` 版本，09 §1.6）用于历史 `file_ref` 事后补传；顺手修正 [`09-event-format.md`](../../spec/09-event-format.md) §5.6 与 [`04-contract-types.md`](../../spec/04-contract-types.md) §2 关于 `file_ref.sha256` 是否必填的不一致，并修正既有文档中"以后加 blob 引用结构不变"的笼统说法（第 2、7 节）。
> - **存储与锚点格式**：租户存储新增 `(b)` 类 `managed_files`、`blob_purge_queue` 与 `(c)` 类 `upload_ledger`；锚点存储（`anchor.json` / 控制面锚点表）新增已执行删除的文件登记 `anchor_file_deletions`，使恢复旧库 + 旧对象备份时先补删原件再对外服务（第 3、6 节）。
> - **操作契约与外化面**：新增暂存上传（HTTP `POST /v1/uploads`、一次性上传页、CLI `saveslot source upload`）、原件流式下载（`GET /v1/sources/{id}/content`）、旧引用补传（`sources.attach`）与带原件导出归档包（Bundle）；MCP 工具参数绝不接收 base64 原始字节（第 4、7 节）。
> - **讲解**：更新定位、数据模型、删除边界与部署指南中关于文件证据的说明（两版同步）。
>
> 审过之后，既有规格澄清（含 `sha256` 矛盾修正）先行落进两版规格与讲解；实现按第 12 节拆为后续 issue。

要定的（#53）：照片、发票、体检单、录音是大量记录的原始证据；仅有外部 `file_ref` 时，"证据在 saveslot 中、可溯源、可隐私删除"对它们并不成立。对象存储不具备与 SQL 共享事务的能力，且原始字节无法从元数据或抽取出的结构化值重算。本决定在不动第一版范围的前提下，定清托管文件的标识分层、去重与授权边界、上传与崩溃一致性、抽取与确定性重放、删除与备份恢复、导出/导入与历史补传，并给出完整的小票端到端推演。

结论：

1. **三层标识彻底分离**：业务证据 `SourceId`（`s_…`）、不可变逻辑文件版本 `FileId`（`fl_…`，系统生成不透明 80 位 Crockford Base32）、物理对象键 `BlobKey`（`BlobStore` 内部实现细节，永不进日志、永不对外暴露）。**绝不用 `sha256`、文件名或 URL 当永久逻辑标识或删除标识。**
2. **严禁在 PostgreSQL 中建 `blob` / `bytea` 字段或存文件字节**。第一版托管文件只作为源数据（证据，新种类 `file`），不新增业务级 `file` 字段类型；未来若支持文档/证件资产类的业务 `file` 字段，数据库列与日志里也只存不透明 `fl_…` 引用。同时在工具指引与规则里明确禁止 Agent 将图片/PDF 以 base64 塞进 `text` 字段。
3. **零跨租户、零跨 slot 去重**。相同字节不等于同一份源数据；跨 slot 各自保存独立 `fl_…` 与物理对象，删一边绝不影响另一边。同一 slot 内多次写入复用同一托管原件，直接沿用现有 `source_ref`（指向同一 `s_…`）。
4. **两阶段写入（先落盘暂存，再随 `write` 原子绑定）**。二进制字节不进 MCP 工具参数，也不进 Postgres 日志；服务端在暂存上传时流式计算 `sha256`、`size`、magic-byte 嗅探 `mime` 并提取图片 `width`/`height`，不修改原图字节，不拆存 EXIF。绑定与暂存 GC 通过 `upload_ledger` 同一 SQL 事务状态机严格互斥。
5. **结构化重放零依赖 Blob、零调用模型（K12）**。OCR 与图片理解在写入前由调用方完成，关键文本放进 `file.excerpt`（自然接入 `literal@1` 字面核对）；缩略图为 `(c)` 类可丢弃缓存，OCR 衍生文本严禁伪装成无关 `tool_result` 源数据。读原件时明确区分 `available`、`erased`、`bytes_not_included`、`missing`、`corrupt`。
6. **SQL 墓碑 ≠ 物理对象已删**。删除确认后立即切断原件下载并清缩略图缓存；到期墓碑清空 `file` 数据块（含 `sha256`、`name`、`mime`、`size`、`width`、`height`、`excerpt`、`locator`），只凭不透明 `fl_…` 驱动可重试的异步 `BlobStore.purge` 并写入锚点 `anchor_file_deletions`，恢复旧库与旧对象备份前按锚点强制补删。
7. **导出分两档 + 历史 `file_ref` 只追加补传**。默认仅日志 NDJSON 导出可完整重建业务态；带 `--include-files` 导出一致快照归档包（宽限期内待删原件默认占位不打包）。历史 `file_ref` 通过追加头事件 `source.file_attached` 补传原件（校验 `sha256` 与 `size` 逐字节一致），绝不改写旧事件。

---

## 1. 现在的状况与必须先澄清的两处规格

- **当前只有外部引用 `file_ref`**（[`03-data-model/01-objects.md`](../../spec/03-data-model/01-objects.md)、[`01-positioning.md`](../../spec/01-positioning.md)「后续规划」）：源数据可为 `file_ref`（文件名、MIME、大小、SHA-256、可选 `origin` 与 `excerpt`），saveslot 不保管原件，删除时如实告知外部文件不受管。
- **已有可复用扩展点**：同 slot 内的 `source_ref` 复用、字段级来源、`log_content` 可清空数据块、按事件类型演进的 `v`（[`09-event-format.md`](../../spec/09-event-format.md) §1.6、§3），以及日志之外防止备份恢复复活删除的锚点删除登记（[`03-data-model/03-deletion.md`](../../spec/03-data-model/03-deletion.md)）。
- **必须修正的规格不一致（`sha256`）**：[`04-contract-types.md`](../../spec/04-contract-types.md) §2 定义 `FileRefSegment.sha256` 为必填，而 [`09-event-format.md`](../../spec/09-event-format.md) §5.6 写 `file` 块的"后三个键可缺"——在六个键 `name, mime, size, sha256, origin, excerpt` 中，`sha256` 落进了后三个。**本决定统一收口为：`file_ref` 的 `sha256` 必填，只有 `origin`、`excerpt`（以及后续可选 `locator`）可缺**，与契约类型和实现校验保持一致。
- **必须修正的笼统说法（"引用结构不变"）**：[`01-positioning.md`](../../spec/01-positioning.md)、[`02-architecture.md`](../../spec/02-architecture.md) §12 与 [`03-data-model/01-objects.md`](../../spec/03-data-model/01-objects.md) 曾简写"将来做文件存储按内容哈希补传，结构不变"。实际分析表明，`sha256` 本身是内容指纹（隐私删除后不能永久留在墓碑或锚点里），也不能充当租户/slot 边界内的删除或访问标识。因此准确口径应为：**外部 `file_ref` 的历史事件与外部引用用法保持不变；托管文件在元数据块新增不透明 `file_id`（`fl_…`），并经 `source.recorded` 新 `v` 与追加事件 `source.file_attached` 接入。**

---

## 2. 身份、存储所有权与 PostgreSQL 禁存 Blob 红线

### 2.1 三层标识与归属

对照 [`03-data-model/01-objects.md`](../../spec/03-data-model/01-objects.md)「标识的写法」新增 `fl_` 前缀（租户内唯一，80 位随机 Crockford Base32，16 个字符，与既有前缀无冲突）：

| 标识 | 归属与生命周期 | 存放在哪 | 能否作为外化定位或删除依据 |
|---|---|---|---|
| `SourceId`（`s_…`，已有） | 归属单个 `slot`，一次证据提交一条 | `source.recorded` 的 `target` 元数据块 | 对外溯源、引用（`source_ref`）、隐私删除目标与下载入口（`/v1/sources/{s_id}/content`） |
| `FileId`（`fl_…`，新增） | 上传时归属租户暂存区；绑定后不可变，永久归属单个 `(slot, s_…)` | `upload_ledger`、`source.recorded`（`v` 新版）或 `source.file_attached` 的 `target` 元数据块、`managed_files`、`blob_purge_queue`、锚点 `anchor_file_deletions` | 内部逻辑文件版本与异步物理删除/恢复补删的唯一永久标识（不透明，不含任何内容信息） |
| `BlobKey`（内部字符串） | `BlobStore` 端口内部实现细节 | 仅在 `BlobStore` 适配器按 `(tenant_id, file_id)` 确定性映射（如本机 `<home>/blobs/<fl_…>`、对象存储 `<prefix>/<tenant_id>/<fl_…>`） | **永不进日志、永不进导出清单、永不对外暴露** |

### 2.2 禁止在 PostgreSQL 建 `blob` / `bytea` 字段与证据/业务字段分界

- **严禁在 PostgreSQL 中存原始文件字节**：
  1. saveslot 的 schema 语言（`FieldType`）**绝不新增 `blob` / `bytea` 字段类型**，业务表、版本表与 `log_content` 永远只存结构化值与受限文本；原因：把二进制塞进 Postgres 会让 `log_content`（已占存储体积 ~50%）、WAL、VACUUM 与单行重放吞吐瞬间崩盘，且无法对接对象存储生命周期与流式断点传输。
  2. 在 MCP 工具指引与 `slot_create` / `record_write` 规则中明确约束：**禁止 Agent 把图片、PDF 等二进制内容编码成 base64 / data URI 塞进 `text` 字段**（含 0.6.0 的超长文本通道 `#704`，其对象仅为 UTF-8 人类可读文本）；文件一律走旁路上传获取 `fl_…` 后以证据提交。
- **证据（源数据）vs 业务字段（本阶段不做）**：
  - 0.7.0 托管文件**只作为源数据（证据）**（小票照片、体检报告 PDF、账单截图、语音备忘），用于支撑结构化业务行的字段值。
  - 若未来需要跟踪"某份证件或合同的当前版本"本身作为业务列，另行新增业务字段类型 `file`；该列在 PostgreSQL 与日志里**依然只存不透明 `FileId`（`fl_…`）**，不存字节，与 `ref` 字段只存行 ID 同构。

### 2.3 K12 状态分类与 `BlobStore` 存储端口

原始文件字节无法从日志元数据或抽取出的字段值重算，**不是可丢弃缓存**。在 [`02-architecture.md`](../../spec/02-architecture.md) §3 的三类之外，将其明确归类为 SQL 租户存储之外的**伴随不可变证据存储（Companion Evidence Store）**：

| 状态 | 所在存储 | 分类 | 丢了会怎样 | 导出 / 重放 |
|---|---|---|---|---|
| 事件日志 `(a)` | SQL 租户存储 | `(a)` 事实 | 不可恢复 | 必导、必重放 |
| `managed_files`、`blob_purge_queue` | SQL 租户存储 | `(b)` 物化状态（仅 `apply` 维护） | 可从日志重放重建（见下说明） | 不导，重放重建（对拍比 `managed_files`） |
| 已绑定的原件字节 | `BlobStore`（本机目录 / 对象存储） | **伴随事实字节**（日志外不可重算证据） | 业务表结构化状态不受影响，但原件证据永久丢失（读回明确报 `missing`，不伪装成已删） | 仅日志导出不带；归档包导出带；**`apply` 重放绝不读它** |
| 未绑定暂存记录 `upload_ledger` 与暂存字节 | SQL + `BlobStore` 暂存区 | `(c)` 本地运行状态 | 尚未提交写入的临时上传失效，调用方重传即可 | 不导、不重放 |
| 缩略图 / 转码预览缓存 | 查看器本地/对象缓存 | `(c)` 本地运行状态 | 按需重新生成 | 不导、不重放 |
| `anchor_file_deletions` | 锚点存储（`anchor.json` / 控制面库） | 日志外锚点 | 丢了会削弱备份恢复防复活，与既有删除登记同边界 | 不导，恢复流程必核 |

> `blob_purge_queue` 归 `(b)` 类说明：墓碑重放时若对应 `fl_…` 尚未标记已物理清除，重放会登记待清理项，后台任务幂等调用 `BlobStore.purge`（对已不存在的对象视为成功）；因此它可从日志重建，不参与对拍的物理完成时刻字段按本地进度记。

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
  readonly size: number;
}

export type BlobPurgeOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly why: "io_error" | "permission" | "stopped"; readonly detail?: string };

export interface BlobStore {
  /** 流式写入暂存位置并落盘持久化（本机 fsync 文件与目录；对象存储校验 ETag/上传完成）后返回。 */
  putStaging(tenantId: string, fileId: FileId, body: ReadableStream<Uint8Array>, maxBytes: number): Promise<BlobPutResult>;
  /** 将已落盘的暂存对象提升到已绑定位置（本机原子 rename + 目录 fsync；对象存储同键前缀或状态标记）。 */
  promote(tenantId: string, fileId: FileId): Promise<void>;
  /** 打开已绑定原件流；对象缺失返回 null，不伪装成空文件。 */
  open(tenantId: string, fileId: FileId): Promise<BlobReadResult | null>;
  /** 物理抹除对象（含暂存位、已绑定位、对象存储历史版本与未完成分片）；对象已不存在视为 ok: true（幂等）。 */
  purge(tenantId: string, fileId: FileId, opts?: { readonly signal?: AbortSignal }): Promise<BlobPurgeOutcome>;
  /** 列举超龄孤儿暂存对象供 GC 核对清理。 */
  listStagedOlderThan(tenantId: string, beforeIso: string, limit: number): Promise<readonly FileId[]>;
}
```

---

## 3. 哈希、权限隔离与去重策略

1. **相同字节 ≠ 同一份源数据**：`sha256` 仅作完整性校验与旧 `file_ref` 补传比对，**绝不作为逻辑主键、访问令牌或永久删除黑名单**。
2. **明确不做跨租户、不做跨 slot 去重**：
   - 两份相同字节分别上传给 `ledger` 与 `tax`，生成两个独立的 `FileId`（`fl_A`、`fl_B`）与两份物理对象；删除 `ledger` 的源数据时物理抹除 `fl_A`，`tax` 的 `fl_B` 毫发无损，也不必向用户披露"你删了证据但字节还通过共享留着"。
   - **同一 slot 内复用原件**：第一次写入记录为 `s_1`（绑定 `fl_A`）；同一 slot 内后续写入直接传现有的 `source_ref: { id: "s_1" }`，不重复上传、不产生冗余字节，且共用同一源数据生命周期。
3. **授权边界与防存在性探测**：
   - **暂存期 `fl_…`**：只有本租户内发起上传的主体（或用户会话）能将其绑定到写入；其他连接实例无法绑定也无法下载未绑定文件。
   - **已绑定 `fl_…`**：**不提供按 `fl_…` 或 `sha256` 裸查/探测接口**；下载统一走 `GET /v1/sources/{s_id}/content`，沿用 `sources` 的 `saveslot.read` + slot 可见范围校验（范围外报 `not_found`，与不存在完全相同）。
   - **删除宽限期内立即断访问**：一旦 `s_id` 被 `deletion.confirmed` 列入待执行删除，下载端点立即返回 `404 not_found`（`source`），同时使缩略图缓存失效。

---

## 4. 上传、绑定与崩溃一致性

### 4.1 两种接入通道（二进制零触碰 LLM 上下文）

- **通道 A（本机 CLI / 有 Shell 的 Agent / 本机 Harness / 直连 HTTP 程序）**：
  - `POST /v1/uploads`（或 CLI `saveslot source upload <path>`），请求体为原始二进制流（`Content-Type` 仅作提示，不盲信），可选请求头带文件名提示 `X-File-Name`（UTF-8）。
  - 所需 scope：`saveslot.write`（只读连接不能上传消耗存储配额）。
  - 单文件体积上限：默认 **25 MiB**（本机 `config.toml` 与服务器环境变量 `SAVESLOT_UPLOAD_MAX_BYTES` 可配；超出流式截断并报 `413 too_large`，`reason: "file"`，附 `limit_bytes`；空文件 0 字节报 `400 invalid_argument`，`reason: "malformed"`）。
  - 允许任意通用二进制原件，但服务端按 magic bytes 嗅探规范 `mime`；原件下载响应一律带 `X-Content-Type-Options: nosniff`、`Content-Security-Policy: default-src 'none'` 与 `Content-Disposition: attachment`（仅对白名单安全图片/PDF 在查看界面专用来源按沙箱预览，绝不在服务来源或查看界面同源执行 HTML/SVG 脚本）。
- **通道 B（纯远程 MCP / 网页对话宿主，无本地文件系统）**：
  - **MCP 工具参数绝不接收 base64 文件字节**。
  - 服务端在服务来源提供短效一次性上传页/预签名直传端点（沿用本人确认页同一套短效单次令牌思路），用户或宿主前端上传完成后获得 `fl_…`，再在 `record_write` 中以 `kind: "file"` 传入 `file: "fl_…"`.

### 4.2 状态转移表（`upload_ledger` + `managed_files`）

| 当前状态 | 触发事件 | 目标状态 | 原子性 / 持久性保证 |
|---|---|---|---|
| — | `POST /v1/uploads` 收到请求 | `uploading` | 分配新 `fl_…`，写入 `upload_ledger(state='uploading', actor, expires_at=now+24h)` |
| `uploading` | `BlobStore.putStaging` 落盘完成 | `staged` | SQL 更新 `upload_ledger` 为 `staged` 并记服务端算出的 `mime, size, sha256, width?, height?`；**只有此事务提交后才向调用方返回 201 与 `fl_…`** |
| `staged` | `write`（或 `sources.attach`）绑定 | `bound` | 先调用 `BlobStore.promote(tenant, fl_…)`（幂等），随后在 `write` SQL 写事务内条件更新 `UPDATE upload_ledger SET state='bound' WHERE file_id=$1 AND actor_allowed AND state='staged' AND expires_at >= $now`（影响行数必须为 1），同事务写事件并插入 `managed_files(state='bound')` |
| `staged` / `uploading` | 超过 TTL（默认 24h）触发 GC | `expiring` → `purged` | GC 先在 SQL 事务执行 `UPDATE upload_ledger SET state='expiring' WHERE file_id=$1 AND state IN ('uploading','staged') AND expires_at < $now`；成功后才调 `BlobStore.purge`，再删/标 `purged`。**与 `write` 绑定在 SQL 行锁上严格互斥，消除竞态** |
| `bound` | `deletion.confirmed`（逐条或整 slot） | `pending_deletion` | 同写事务 `apply` 将 `managed_files.state` 置为 `pending_deletion`；立即切断下载并清缩略图缓存 |
| `pending_deletion` | `deletion.cancelled` | `bound` | 同写事务 `apply` 恢复 `managed_files.state` 为 `bound`；下载立即恢复 |
| `pending_deletion` | `deletion.executed`（墓碑） | `purging` | 先写锚点 `anchor_file_deletions(file_id, state='pending')` → SQL 墓碑提交清空 `file` 数据块、写 `blob_purge_queue` 并置 `managed_files.state='purging'` → 后台任务调 `BlobStore.purge` |
| `purging` | `BlobStore.purge` 返回 `ok: true` | `purged` | 更新 `blob_purge_queue` 完成、`managed_files.state='purged'`、锚点标记 `purged` |

### 4.3 崩溃恢复矩阵

| 崩溃点 | 磁盘 / SQL / 锚点残留状态 | 恢复行为与调用方体验 |
|---|---|---|
| 上传流中途断开或进程崩溃 | `BlobStore` 暂存位可能有半成品；`upload_ledger` 无记录或停在 `uploading` | 调用方收到错误或超时；`uploading` 超 TTL 后 GC 置 `expiring` 并 `purge`；不在 `upload_ledger` 且超安全窗（1h）的孤儿暂存对象由 `listStagedOlderThan` 核对后 `purge` |
| `putStaging` 落盘成功，SQL 置 `staged` 前崩溃 | 暂存对象完整存在，但 `upload_ledger` 仍为 `uploading` | 调用方未拿到 201 与 `fl_…`，重传生成新 `fl_…`；旧孤儿按上条清理 |
| `staged` 返回后调用方崩溃，从未发 `write` | `upload_ledger` 停在 `staged`，对象在暂存位 | 24h 后 GC 原子转 `expiring` 并物理删掉 |
| `promote` 已执行，但 `write` SQL 事务回滚或进程崩溃 | 对象已在绑定位置，但 `upload_ledger` 仍为 `staged`、日志无事件 | `write` 未提交，调用方收到失败可重试（`promote` 幂等）；若放弃，TTL 到期 GC 执行 `purge` 同时清暂存位与绑定位 |
| `write` SQL 事务已提交，响应发回前崩溃 | 日志已记录 `source.recorded`，`upload_ledger` 已 `bound` | 调用方带同一幂等键（或 10 分钟窗口内相同请求）重发 → K13 直接回放原回执，**不因 `upload_ledger` 已是 `bound` 而误拒** |
| 另一次不同写入试图绑定已 `bound` 的 `fl_…` | 目标 `fl_…` 属于别的源数据 | 条件更新命中 0 行，报 `400 invalid_argument`（`reason: "file_already_bound"`），提示同 slot 改用 `source_ref` 或重新上传 |
| `deletion.executed` 墓碑提交后、物理 `purge` 完成前崩溃 | SQL 数据块已清空，`blob_purge_queue` 与锚点留有 `fl_…`，物理对象仍在 | 服务重启或定时任务扫描 `blob_purge_queue` 继续幂等重试 `BlobStore.purge`；`/health`、`saveslot status`、`doctor` 如实显示尚有待清原件 |
| 墓碑已执行并物理 `purge` 后，运维还原旧 SQL + 旧 `BlobStore` 备份 | 旧 SQL 里该源数据未删，旧对象存储里 `fl_…` 复活，但锚点里保留已执行记录 | 恢复流程在对外服务前按锚点补落墓碑，并强制对锚点中全部已执行 `fl_…` 调用 `BlobStore.purge`，确保旧对象不可见且被抹除 |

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
  file: FileId;                                   // 必填：来自 POST /v1/uploads 的 fl_…
  name?: string;                                  // 可选：调用方给的展示文件名（省略时沿用上传时提示名或省略）；不可信文本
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
| **必须** | `mime`、`size`、`sha256`、`width`、`height` | 上传时服务端确定性提取并校验，写入 `file` 数据块 | 验真、去重排错、查看器渲染；隐私删除时随 `file` 块整块抹除 |
| **强烈建议** | `excerpt` | 写入前由多模态 Agent / Harness 提取的关键 OCR 原文或语义摘要 | 让纯文本 Agent 可检索、可复核，并让 `literal@1` 字面核对对图片证据生效 |
| **可选** | `name` | 调用方或上传提示 | 仅作 UI 展示标签（截图常见 `image.png`，不可作语义依据） |
| **不拆存** | 原始 EXIF（GPS 经纬度、设备序列号） | 不拆进任何结构化块 | 原图字节逐字节保留在受隐私删除保护的 `BlobStore`（不暗改字节以保 `sha256` 一致）；去 EXIF 由客户端上传前自行决定 |

### 5.3 确定性重放与衍生品血缘

- **K12 零模型、零读 Blob**：结构化数据重放、对拍（`log.reconcile`）与隐私删除重放**永远只读 SQL 日志，不访问 `BlobStore`，不重跑 OCR 或模型**。
- **衍生品血缘（防隐私删除漏删）**：
  - 查看器缩略图 / 转码严格属于 `(c)` 类可丢弃缓存，以 `fl_…` 为键，不进日志，源数据进入删除宽限期立即清除；
  - 保留的 OCR 文本直接作为同一源数据的 `excerpt`（或后续显式绑定到该 `source_seq` 级联范围的衍生块），**绝不能另建一条独立的 `tool_result` 源数据**，否则删除原图时 OCR 副本会残留。
- **读原件字节的五种明确状态**（`sources` `get` 附带 `file_status`，`/content` 流式下载按状态响应，**绝不混淆丢失/损坏与刻意删除**）：

  | 状态 | 含义 | `/v1/sources/{id}/content` 响应 |
  |---|---|---|
  | `available` | 原件存在且流式校验 `sha256` 与 `file.sha256` 一致 | `200 OK` 流式返回原件字节 |
  | `pending_deletion` | 源数据处于 24h 删除宽限期 | `404 not_found`（`source`），立刻切断访问 |
  | `erased` | 隐私删除已执行，元数据块与原件均已抹除 | `410 Gone`（`invalid_argument` / `content_deleted` 或 `sources` 标明已删） |
  | `bytes_not_included` | 由仅日志 NDJSON 导出导入，原件字节未随包迁入 | `404 not_found`（`file_bytes_not_included`，与删除和损坏明确区分） |
  | `missing` / `corrupt` | 源数据未删除，但 `BlobStore` 缺对象或流式 `sha256` 不符 | `500 internal`（带 `incident` 编号），服务日志记 `blob_missing` / `blob_corrupt` 并由 `saveslot doctor` 报告 |

---

## 6. 删除、物理抹除与备份恢复

1. **删除范围与隐私不变量（[`09-event-format.md`](../../spec/09-event-format.md) §9）**：
   - `deletion.executed` 墓碑清空 `source.recorded` 的 `file` 数据块与 `stated_at` 数据块后，全库检索不到文件名、`mime`、`size`、`sha256`、宽高、`excerpt`、`locator`；
   - 元数据块仅保留不透明 `fl_…`（供 `blob_purge_queue` 异步重试与锚点防复活使用，**不保留内容哈希 `sha256`**）。
2. **异步物理抹除与可观测性**：
   - 借鉴 [`residue-cleanup-managed-postgres.md`](residue-cleanup-managed-postgres.md)：SQL 墓碑提交后，后台物理清理器从 `blob_purge_queue` 取项调用 `BlobStore.purge(tenant_id, file_id)`，要求适配器同时清除**对象存储版本控制的历史版本、未完成分片与临时文件**；
   - 清理失败按指数退避重试（不回滚已提交的 SQL 墓碑），并在 `/health`、`saveslot status`、`saveslot doctor` 暴露待清理数与失败原因（只报不透明 `fl_…` 与错误类别，不报内容）。
3. **整 slot 删除联动**：
   - 整个 slot 的删除确认（`deletion.confirmed`，`target.kind: "slot"`）后，该 slot 下全部已绑定 `fl_…` 立即进入 `pending_deletion`（下载全部 404）；墓碑执行时，将 `managed_files` 中归属该 `slot_id` 且绑定于 `upto` 之内的全部 `fl_…` 批量记入 `blob_purge_queue` 与锚点 `anchor_file_deletions` 并逐一物理抹除。
4. **备份恢复防复活**：
   - 本机 `anchor.json`（格式升版）与服务器模式控制面库新增 `anchor_file_deletions(tenant_id, file_id, deletion_id, state)`；
   - 恢复旧 SQL 备份或旧 `BlobStore` 备份时，在对外服务前先跑恢复流程：除既有按删除登记补落 SQL 墓碑外，遍历 `anchor_file_deletions`（以及已执行整 slot 删除覆盖的 `fl_…`）强制调用 `BlobStore.purge`，全部完成后才对外服务。
   - **维持现有边界并如实披露**：用户此前导出的本地归档包、以及连同锚点存储一起被系统快照（如 Time Machine）整体回滚的副本，不由 saveslot 控制，删除回执与文档照旧写明。

---

## 7. 导出、导入与历史 `file_ref` 补传

### 7.1 两档导出与一致边界

| 模式 | 格式与内容 | 适用场景 | 导入后的原件状态 |
|---|---|---|---|
| **仅日志导出（默认）** | 既有 NDJSON（[`09-event-format.md`](../../spec/09-event-format.md) §8） | 快速迁移结构化账本与完整历史重放 | `source.recorded`（`kind: "file"`）正常重放恢复全部业务表；原件字节标为 `bytes_not_included` |
| **完整证据归档（`--include-files`）** | 归档容器（`.tar`，CLI 可再包一层 age 加密）：`log.ndjson` + `blobs/manifest.json` + `blobs/<fl_…>` | 完整带走业务状态 + 可校验原件字节 | 完整恢复业务状态与全部原件字节 |

**归档包关键规则：**

- **一致边界**：清单先定下 `upto` 与 `upto_hash`；只打包在 `seq <= upto` 已绑定且未到期抹除的 `fl_…`。
- **宽限期内待删原件**：当 `pending_deletions: "placeholder"`（默认）时，待删源数据的 `file` 块已写成占位，其原件字节**绝不打进归档包**，在 `blobs/manifest.json` 记为 `{"file_id": "fl_…", "state": "pending_deletion"}`；仅在用户会话显式要求 `include_pending_deletion` 时打包字节。
- **导出时缺失或损坏原件**：打包每个对象时流式重算 `sha256` 并与事件 `file.sha256` 核对；遇到缺失或损坏默认中止导出并报错（明确报出 `source_id` / `fl_…` 与原因），不静默漏打；显式传 `--allow-missing-blobs` 时才继续并在 `blobs/manifest.json` 明确标 `missing` / `corrupt`。
- **导入失败与重入**：沿用 [`02-architecture.md`](../../spec/02-architecture.md) §8 导入 6 步与锚点 `importing` 标记——先将归档包里的原件流式落入 `BlobStore` 导入暂存区并逐一校验 `sha256` 与 `file.sha256` 一致，再重放 SQL 到暂存租户存储；第 ⑤ 步换入前将暂存原件批量 `promote` 到目标租户位；中途崩溃重入时，目标仍为空则清掉导入暂存原件与暂存库，已换入则继续完成锚点重建。

### 7.2 历史 `file_ref` 补传（`source.file_attached`）

- **只追加，不改写旧事件**：允许用户在原始文件仍然可得时，为已有的外部引用 `file_ref` 补传原件：
  1. 先经 `POST /v1/uploads` 上传原件拿到 `fl_…`；
  2. 调用 `sources.attach({ source: s_id, file: fl_… })`（所需 scope：`saveslot.write`，且 `s_id` 所在 slot 可见）；
  3. 服务端校验：`s_id` 是当前 slot 里仍有效的 `file_ref`（未删、未待删、尚未绑定托管原件），且 `upload_ledger` 中服务端算出的 `sha256` 与 `size` **与原 `source.recorded` 的 `file` 块逐字节一致**（不一致报 `invalid_argument` / `file_hash_mismatch`；原件已丢失无从上传时无法补传，明确不可恢复）；
  4. 追加头事件 **`source.file_attached`**（第一个 `v` 取引入它的 `event_format` 版本，09 §1.6；带 `ctx` 与幂等块；元数据块 `target: { source_seq, source_id, file_id }`；无用户内容数据块），同事务将 `upload_ledger` 置 `bound` 并插入 `managed_files`。
- 补传之后，针对 `s_id` 的隐私删除同时覆盖原 `file_ref` 的全部数据块以及新绑定的 `fl_…` 物理抹除。

---

## 8. 端到端推演：一张小票的完整生命周期

按 #53 要求，用一张 54 元午餐小票照片完整走一遍全部边界场景：

1. **同一字节进入两个 slot**：用户将小票照片 `receipt.jpg` 分别上传到 `ledger` 与 `tax`。
   - `ledger` 侧上传得 `fl_A` → 多模态 Agent 抽取 `amount: 54 CNY, date: 2026-11-10, category: "餐饮"`，把小票关键 OCR 行写进 `file.excerpt`（**不额外建 `tool_result` 源数据**），写入 `ledger.expenses` 行 `r_1`，产生源数据 `s_1`（`kind: "file"`，`target.file_id: "fl_A"`）。查看界面按需生成缩略图缓存 `thumb(fl_A)`（`(c)` 类）。
   - `tax` 侧独立上传同一张图得 `fl_B` → 写入 `tax.deductions` 行 `r_9`，产生源数据 `s_2`（`target.file_id: "fl_B"`）。`fl_A` 与 `fl_B` 在 `BlobStore` 各自独立，无跨 slot 共享。
2. **独立证据纠错**：用户之后说"这笔其实算商务招待，不是普通餐饮"；Agent 以 `user_message`（`s_3`）对 `r_1.category` 发起 `intent: correct` 写入。此时 `r_1` 的 `date`、`amount` 由 `s_1` 支撑，`category` 由 `s_3` 独立支撑。
3. **途中崩溃核验**：
   - 若 `fl_A` 上传完成但 `write` 前崩溃 → 24h 后 GC 原子转 `expiring` 清理 `fl_A`，`ledger` 干净；
   - 若 `write` 提交后回执丢失 → 重发带同一幂等键直接回放 `r_1` 回执，不重复建行也不报错。
4. **隐私删除 `s_1`（明确删除选择范围）**：用户发起对 `s_1` 的隐私删除。
   - **删除选择什么、不删什么**：删除目标是 `s_1`（不是整张小票记录，也不跨 slot）。`ledger` 的 `r_1` 因必填字段 `date`/`amount` 仅由 `s_1` 支撑而在重放中整行删除（若表允许这些字段为空，则仅由 `s_3` 独立支撑的 `category` 会保留下来）；**`tax` 中的 `s_2` 与 `fl_B` 完全不受影响**。
   - **宽限期内**：`GET /v1/sources/s_1/content` 立即返回 `404 not_found`，`thumb(fl_A)` 立刻清除；`s_1` 的 `file.excerpt`（OCR 副本）同步不可读，无残留 `tool_result`。若此时撤回（`deletion.cancelled`），`r_1` 与 `fl_A` 访问立即恢复。
   - **到期执行墓碑**：`deletion.executed` 清空 `s_1` 的 `file` 块（`name`/`mime`/`size`/`sha256`/`width`/`height`/`excerpt`/`locator` 全抹除），写 `blob_purge_queue(fl_A)` 与锚点 `anchor_file_deletions(fl_A)`；后台任务物理删除 `fl_A` 及其对象版本与临时文件。
5. **缺失 Blob vs 刻意删除**：假如磁盘故障导致 `tax` 里的 `fl_B` 物理文件丢失，`tax.deductions` 的结构化行 `r_9` 照常可读、可重放、可对拍；但请求 `GET /v1/sources/s_2/content` 返回 `500 internal` 并在日志与 `saveslot doctor` 明确报 `blob_missing`，绝不伪装成 `erased`。
6. **导出与旧备份恢复**：
   - 在 `s_1` 宽限期内导出归档包（默认 `placeholder`）→ `fl_A` 字节不进包，`blobs/manifest.json` 记为 `pending_deletion`；
   - `s_1` 到期物理删除后，若运维错误地把昨天旧的 SQL 备份与旧的 `BlobStore` 备份一起还原（锚点未回滚）→ 启动恢复流程先按锚点补落 `s_1` 墓碑并强制对旧对象存储里的 `fl_A` 执行 `BlobStore.purge`，再对外服务，`fl_A` 绝不复活。

---

## 9. 对内核不变量（K1–K14）、契约与事件格式的影响评审

| 项 | 是否改动 | 影响说明 |
|---|---|---|
| **K1** | 不变 | 事件头仍不含任何用户内容、哈希或文件名；`fl_…` 是不透明元数据，`file` 数据块由墓碑整块清空 |
| **K3** | 明确边界 | SQL 物化状态仍只由 `apply` 改；`BlobStore` 的暂存写入在 `write` 之前、物理抹除在墓碑提交之后异步执行（与 PostgreSQL `residue_cleanup` 同一边界） |
| **K4** | 增强 | 托管原件成为一等源数据，提供可校验的原始证据字节 |
| **K10** | 明确口径 | 经 `sources` 下载原件内容（`GET /v1/sources/{id}/content`）记入 `read_log`（记 `source_id`，不记字节与哈希）；暂存上传 `POST /v1/uploads` 是写入准备，不记读取记录 |
| **K11** | 延伸至伴随存储 | 隐私删除级联延伸至 `BlobStore` 物理对象、对象版本、缩略图缓存及锚点 `anchor_file_deletions` 恢复补删；导出副本与连同锚点一起回滚的系统快照维持现有边界 |
| **K12** | 明确分层 | `(b)` 类结构化状态重放 100% 只依赖 `(a)` SQL 日志，绝不读 `BlobStore`、绝不调模型；已绑定原件字节为日志外不可重算的伴随事实字节，暂存上传与缩略图为 `(c)` 本地运行状态 |
| **事件格式** | 新增 `v` 与新类型 | `source.recorded` 新增 `v` 支持 `kind: "file"`（`target.file_id`、可选 `width`/`height`/`locator`）；新增头事件 `source.file_attached`（首 `v` 取引入它的 `event_format` 版本）；同步修齐 `file_ref.sha256` 必填。遵循 [`server-more-than-one-process.md`](server-more-than-one-process.md) 第 8 条两步滚动升级或停机升级规则 |
| **操作契约** | 新增端点与原因码 | 新增 `POST /v1/uploads`、一次性上传页、`GET /v1/sources/{id}/content`、`sources.attach`、`export --include-files`；新增明确错误原因：`too_large(file)`、`invalid_argument(file_already_bound | file_hash_mismatch | file_not_attachable)`、`not_found(file | file_bytes_not_included)`、`unavailable(blob_store_not_configured)` |

---

## 10. 不在这份决定里

- 本决定稿不附带代码实现（上传端点、具体对象存储厂商选型与适配器、媒体转码 worker 均留给后续实现 issue）。
- 业务级 `file` 字段类型（把文档作为可变业务列跟踪）。
- 跨节点文件同步、跨租户或全局内容去重。
- 重放期间重跑 OCR/模型、永久内容哈希黑名单、或承诺删除用户已带出到 saveslot 外部的副本。
- 长期冷文件分层归档策略与云端存储计费配额细则（计费配额衔接 `#55`）。

---

## 11. 怎么验

- **状态机与崩溃恢复**：构造覆盖第 4.3 节全部 8 个崩溃点的测试，验证无孤儿长期泄漏、绑定与 GC 并发零竞态、K13 幂等重放不误拒、重用已绑定 `fl_…` 被拒。
- **权限与去重隔离**：限定 slot 范围的连接实例无法下载范围外原件（`not_found`）；未绑定暂存文件不能被其他连接实例绑定或下载；同一字节上传两个 slot 后删除其一，另一 slot 原件完整性校验照常通过。
- **重放与删除不变性**：清空或断连 `BlobStore` 后，从空 SQL 存储重放日志与 `log.reconcile` 逐行通过；隐私删除确认后原件立即 404 且缩略图失效；到期后 `file` 数据块全清、全库搜不到文件名与 `sha256`、`BlobStore` 对象被物理移除；恢复旧 SQL + 旧 `BlobStore` 备份后经锚点补删不复活。
- **缺失/损坏语义分离**：人工删掉或篡改 `BlobStore` 中未删除原件的 1 个字节，读取报 `missing` / `corrupt` 且 `saveslot doctor` 检出，绝不报 `erased`。
- **导出/导入与历史补传**：仅日志导出导入后业务表一致且原件标 `bytes_not_included`；带 `--include-files` 归档包导出跳过宽限期占位原件、导入后逐字节复核 `sha256`；对旧 `file_ref` 补传哈希匹配成功、不匹配拒绝，补传后隐私删除联动物理抹除。
- **Schema 禁存 Blob 守卫**：`schema_draft` 拒绝未知 `blob` / `bytea` 字段类型（`unknown_type`）；MCP 规则测试守住禁止 base64 塞进文本字段的指引。

---

## 12. 分步交付

1. **PR 1（本决定稿）**：评审定稿后，立即在两版规格与讲解中落地现有澄清（修齐 `file_ref.sha256` 必填矛盾，修正"引用结构不变"口径，记录 K12 伴随证据存储边界）。
2. **PR 2（`BlobStore` 端口 + 本机目录实现 + 暂存上传与 GC）**：实现 `BlobStore` 端口、本机文件适配器、`upload_ledger`、`POST /v1/uploads` 与 `saveslot source upload`（暂不开放写入绑定，单独验崩溃与 GC）。
3. **PR 3（事件格式 + 写入绑定 + 下载 + 隐私删除与锚点防复活）**：实现 `source.recorded` 新 `v`、`kind: "file"`、`managed_files`、`GET /v1/sources/{id}/content`、`blob_purge_queue`、`anchor_file_deletions` 与恢复补删，以及全部收据端到端测试。
4. **PR 4（导出归档包 + 旧 `file_ref` 补传 + 远程上传页 + 对象存储适配器）**：实现 `--include-files` 归档包导出/导入、`source.file_attached`、远程一次性上传页与 S3 兼容对象存储适配器。
