# 决定：网页会话里用户本人的读不进读取记录

> 待审。改动面：
> - **不变量 K10**：契约里的读取操作照旧记入 `read_log`，但租户自己的用户在自己的网页会话里发起的读除外（第 2 节）；这个例外由内核调用上下文里的一个标志表达，只有服务层按解析出的凭证给出（结论 3）。
> - **规格**：02-architecture（K10、§3 的判据、§4「`ops` 的调用上下文」、§7「read_log 的持久性」与「Artifact 试跑的读取」）、03-data-model「读取记录」、04-contract（§2 兜底与「什么算读到」、§10 `changes` 与 `resolve`、§11 `read_first`）、04-contract-types 的 `schema_updated` 与 `possibly_affected`、12-artifacts/03-evaluation 第 1 节的表与第 6 节第一条、13-web-viewer/02-sessions §1 与 §3、13-web-viewer/05-browsing 第 2、3 节、06-cli 8.3、指南两处（两版）、11-claims 两条断言（第 5 节，随代码改）；决定记录 `viewer-and-artifacts` 第 4 节加一句指针（随这份决定）。
> - **事件格式、存储格式、契约的类型**：都不改。
>
> 审过之后按第 5 节随代码落进规格。

要定的：网页会话（网页查看界面）里，用户本人浏览表格、读表结构、看历史与来源、看待处理事项、打开或刷新 Artifact，这些读要不要记进 `read_log`。

结论：

1. **租户自己的用户在自己的网页会话里发起的读，一律不写 `read_log`，也不更新 `last_read`。** 包括浏览查看界面的每一种读，所有者打开或刷新 Artifact 时的求值，以及其他操作附带的读：`artifact.update`（只改版式）与 `artifact.restore` 保存前的试跑、`artifact.health` 与带 `check: true` 的 `artifact.get` 的那次求值、`deletion_preview`、`resolve` 答 `confirmation_mismatch` 时附带的那次详情读（第 4 节）。
2. **`/web` 上不拿调用方本人过去的读当作它看过的东西。** 网页会话解析出来的主体就是用户主体，和命令行、API 上的用户会话是同一个 actor；内核的兜底、提示与好几处判断都按 actor（与 task）去查本人的读与回执，把它当作「调用方看过」。所以只「不写」还不够，`/web` 上这些地方一律当作没读过：
   - **不兜底**：不查 `last_read`，也不查本人的回执。`ver`、`item_ver`、`sv` 都明确带上，没带的答 `read_first`，原因一律是 `no_read`（不去查别的 task 下的读，不答 `task_mismatch`）；`since: "my_last_read"` 答 `read_first`（`no_read`）。命令行先读过同一项、同一张表，也照样如此。
   - **写入方不算读过别的事项**：一次写入碰到另一个开着的事项的目标时，内核按「写入方读过那一项的当前版本没有」决定取代（`overwritten`）还是刷新（01-objects「不过期：合并、取代与刷新」；事件格式 `item.refreshed` 的 `writer_had_read`）。`/web` 上这一查也关掉，`writer_had_read` 恒为 `false`：另一项被刷新、保持打开，不会被取代，即使同一个用户刚在命令行看过它的详情。查看界面经 `resolve` 走到这里（确认或裁决冲突的写入碰到另一项的目标）。这是安全的方向：一个候选只由看过它的人关掉，人可以在查看界面里处理它。
   - **不给按读取算的提示与标记**：`schema_updated`（「你上次读到的 `sv` 落后了」）、行标记 `possibly_affected`（「你读过的版本后来受了影响」）与 `query` 的 `marks_summary.possibly_affected` 计数，在 `/web` 上都不给。
   - **照旧能读的**：`/web` 有意读读取记录的地方，和 `/v1` 上一样：读取审计页（`reads.list`）、`history` 时间线里列出谁读过各版本、`history` 明确给出的读取点 `as_of: {read}` 与 `as_of: {task}`。这些是请求里点名要读的，不是把过去的读当作看过。查看界面每次按当前状态显示，带着 `corrected` 等描述行本身状态的标记。
3. **机制：内核调用上下文里的一个标志。** 服务层按解析出的凭证设它：凭证是租户自己的用户的网页会话时才设，任何请求参数、请求头或 Cookie 都设不了它；内核看不到凭证种类，只照标志执行。它同时管两件事：不写读取记录；不按调用方本人的读去查（结论 2）。它要同时到达读、写（`resolve`）与提示三条路径，所以放在调用上下文里，而不像 `sql` 的读取来源那样做成单个操作的选项；它是上下文里第一个契约不收、只由服务层给的字段。除租户自己的用户的网页会话外，任何入口（`/v1`、MCP、服务来源的确认页）都不能让读不记、让兜底不查；11-claims 加断言（第 5 节）。嵌入 SDK 的宿主自己构造上下文时，这条保证靠宿主遵守：宿主就是服务层。
4. **照记的**：连接实例的读，包括 Agent 求值 Artifact（读取来源是 Artifact）；命令行与 API 上用户会话的读（`my_last_read` 依赖它）；以及不属于结论 1 的网页会话：被共享的账户查看、所有者生成快照（`viewer-and-artifacts` 第 4 节表里的这两行，照那里的规定记）。
5. **`item_ver` 的保证换一种方式成立**：`/web` 上不留任何「读过」的状态，也不把过去的读当作看过，所以「看过详情才算读过 `item_ver`」在这里没有东西可查。保证靠的是：`item_ver` 只由一项的详情给出（以及契约第 2 节列的那几种），页面能带的只有从详情拿到的那个；`/web` 上不带 `item_ver` 的 `resolve` 答 `read_first`（第 3 节）。
6. **不在这份决定里**：公开链接的服务端刷新（服务按间隔替所有者求值，不经网页会话），以及共享给别的账户之后的查看怎么记，留给共享与公开链接那一版一起定；在那之前它们不套用结论 1。

---

## 1. 现在的状况

- K10：契约里的读取操作记入 `read_log`，只记版本、不记值，查询条件只记结构指纹。`activity` 与生成 MCP 的 `instructions` 不记（02-architecture 内核不变量表 K10）。
- 网页会话是用户主体加一个收窄的操作集合（13-web-viewer/02-sessions §1）。规格说它的读不作为命令行或 API 上用户会话写入时的兜底读取，也不作为后者的 `my_last_read`；但内核按 actor 查兜底、查提示，网页会话与用户会话是同一个 actor，这句话今天没有机制撑着（结论 2、3）。
- `viewer-and-artifacts` 第 4 节的表把「所有者查看（网页会话）」的读取记录记在用户主体名下，读取来源是 Artifact；12-artifacts/03-evaluation 第 1 节同样。
- 查看界面先发布的范围只有 Artifact，浏览与人的环节随后加入（13-web-viewer/05-browsing）。浏览页读得多：翻页、排序、打开一条记录、看它的历史与来源、来回切换表，每一下都是一次读。

## 2. 为什么不记

`read_log` 有三个用途（03-data-model「读取记录」），对网页会话里用户本人的读都用不上：

- **纠错影响**：数据改正之后，找出读过旧值的任务，给连接标 `possibly_affected`。提醒的对象是连接；网页会话不是连接，查看界面每次都按当前状态显示，带着标记。
- **按时刻还原**：某个任务当时看到的是哪个版本。网页会话没有任务，它的读也不作写入兜底的依据（结论 2）。
- **安全审计**：哪个连接读了哪些数据。审计的对象是 Agent，不是用户本人看自己的数据。

记下来却有代价：读取审计里塞满用户自己的翻页与刷新，把 Agent 的读淹没了；`reads.list` 按 Artifact 过滤时，所有者自己打开的那几次也混在 Agent 的求值里；为了不让审计失控，还得限制页面什么时候重读。

只不写、不停查也不行：同一个用户在命令行里读过之后，查看界面的写会兜底到命令行那次读，`/web` 上的 `my_last_read` 会按命令行的位置给出变化，命令行留下的旧 `sv` 会让 `/web` 上每次调用都带着消不掉的 `schema_updated`。所以「不写」与「不把过去的读当作看过」由同一个标志一起管（结论 3）；`/web` 照旧能有意读读取记录（读取审计页、明确的 `as_of` 读取点）。

## 3. 不变的

- **`item_ver`**：契约第 2 节的规则（看过一项的详情才算读过它的 `item_ver`）对命令行与 API 照旧。`/web` 上不记，也不把过去的读当作看过，这条规则在那里无从查起；起作用的是另一面：`item_ver` 只由一项的详情给出（以及契约第 2 节列的那几种回执），页面能带上的只有从详情拿到的那个，所以处理一项之前，页面一定已经拿到过它的当前内容。`/web` 上不带 `item_ver` 的 `resolve` 答 `read_first`，命令行先看过这一项也一样；带详情给的 `item_ver` 照常处理，事项在这之后变了就答 `confirmation_mismatch`，附带的 `current` 在 `/web` 上不算读过（结论 1），页面拿它的 `item_ver` 再确认一次。
- **调用记录**：照旧，但只在服务器模式、部署方打开了调用记录时才有（02-architecture §9「调用记录」，`SAVESLOT_CALL_RECORDS` 缺省关）：网页会话每个请求一条，`via` 是 `session`，路由名是 `web.` 加对应的 `/v1` 路由名（13-web-viewer/02-sessions §3）。它写在服务进程的标准输出上，由部署方收集，用户自己看不到；本机模式没有调用记录。所以只有在服务器模式、部署方打开了它时，才看得出网页会话在什么时候调了哪个读操作；它也不记读到了哪些行与版本。
- **限流、作废链、操作集合**：都照旧。
- **`activity`**：本来就不记读取。`/web` 上调它照旧在用户主体名下写 `activity_last_seen`（最近一次调用的时刻，不是读取记录，04-contract 第 10 节 `activity`）。

## 4. 边界情形

- **同一个用户既开查看界面又用命令行**：命令行上用户会话的读照记，`my_last_read` 只来自命令行的读；在查看界面里看过，不会让命令行的写入兜底到那次查看。反过来，命令行的读也不会让查看界面兜底（结论 2）：两边各自明确带版本。
- **网页会话读到的内容之后被删除**：`read_log` 里本来就没有这次读，删除时不需要清它，也不留新的残留。
- **Agent 求值同一个 Artifact**：连接实例的求值照记，读取来源是 Artifact；所有者在查看界面里打开同一个 Artifact 不记。所以读取审计按 Artifact 过滤时，只看到 Agent 的求值。查看界面的读取审计页说明「这里不含你在查看界面里的查看」。
- **本机模式与服务器模式**：看的是凭证种类，不看部署。本机模式的短期令牌与服务器模式的 Cookie 会话都是网页会话，同样不记，也同样不把过去的读当作看过。本机模式没有调用记录，网页会话的读在本机除了 `activity_last_seen` 不留痕迹（第 6 节）；服务器模式下，签发 `confirm_url` 还会写 `confirmations` 一行。
- **本机模式的读取缓冲**：网页会话的读不进缓冲（02-architecture §7「read_log 的持久性」），不会混进 Agent 的读，也不会在下一次写入前被刷进 `read_log`。
- **其他操作附带的读**：`artifact.update`（只改版式）与 `artifact.restore` 保存前以调用方身份试跑每一条查询（12-artifacts/01-spec-format §6 第 3 步）；`artifact.health` 与带 `check: true` 的 `artifact.get` 以缺省参数求值一次；`deletion_preview` 读出它要删的范围；`resolve` 答 `confirmation_mismatch` 时在写事务里读一次这一项的详情，回滚后记下来（契约第 10 节 `resolve` 第 4 步）。经用户会话与连接实例照记（02-architecture §7「Artifact 试跑的读取」；`deletion_preview` 是写读取记录的读操作，05-surfaces 第 1 节），经自己的网页会话都不记，与结论 1 一致。
- **`since: "my_last_read"`**：`/web` 上的 `history` 带它总是答 `read_first`（`no_read`），因为 `/web` 上不把过去的读当作看过（结论 2），不是因为恰好没有记录；查看界面不用它，要看变化，用具体的位置（05-browsing 第 7 节）。
- **共享查看与快照**：被共享的账户查看（它自己的网页会话加共享授权、以所有者租户的用户主体执行）与所有者生成快照（`viewer-and-artifacts` 第 4 节表里的这两行），都不在结论 1 里，照 `viewer-and-artifacts` 第 4 节记；那个标志对它们不设。
- **网页会话自己的写**：它能做的写都不靠读取兜底：`resolve` 带 `item_ver`，`delete` 带 `dc_`，Artifact 的写带修订令牌；管理的几个操作（`connections.revoke` / `update`、`slots.remove`）本来就不带版本令牌。所以 02-sessions §1 里「网页会话自己的写入照常按它自己的读取兜底」那半句删掉。

## 5. 改哪些已有的规定

除注明的两条外，随代码的 PR 一起改，规格中英两版同步：

- **02-architecture 内核不变量表 K10**：说明一栏加一句：「租户自己的用户在自己的网页会话里发起的读不记读取记录、不更新 `last_read`；`/web` 上也不拿调用方本人过去的读当作它看过的东西（13-web-viewer/02-sessions §1）」。
- **02-architecture §3「内核不变量与服务层策略」的判据**（「关掉就不成立的进内核，任何用法都关不掉」）：加一句说明这个例外不是「关掉」K10：服务层按凭证种类设标志，内核照标志执行；除租户自己的用户的网页会话外，任何入口都不能让读不记。
- **02-architecture §4「`ops` 的调用上下文」的表**：加这个标志一行：只由服务层按解析出的凭证给出，不是契约参数；写明它为什么在上下文里（要到达读、写与提示三条路径），与紧接的「`sql` 的读取来源不在上下文里」那一句对照。
- **02-architecture §7「read_log 的持久性」**：服务器模式那段「没记下的读不交给调用方」限定为要记的读；「Artifact 试跑的读取」加一句：经自己的网页会话的试跑不记（`artifact.update`、`artifact.restore`）。
- **03-data-model/01-objects「不过期：合并、取代与刷新」的表与 02-architecture 的事项生命周期一行**：写明 `/web` 上的写入方不算读过，另一项被刷新、不被取代；09-event-format `item.refreshed` 的 `writer_had_read`（「写入时查一次读取审计」）相应写明 `/web` 上恒为 `false`。
- **03-data-model/02-integrity-and-records.md「读取记录：read_log」**：在「`activity` 不记」那一条旁边加一条「租户自己的用户在自己的网页会话里的读不记，`/web` 上也不拿本人过去的读当作看过」，写明三个用途为什么都用不上（第 2 节的要点）。
- **04-contract 第 2 节「兜底」**（它说兜底只在这一节定义）：加 `/web` 上不兜底，`read_first` 的原因一律是 `no_read`；「什么算读到 `item_ver`」里 `confirmation_mismatch` 附带的 `current` 在 `/web` 上不算。第 6 节表里三行「`item_ver`（或兜底）」、第 10 节 `changes` 的 `my_last_read` 与 `resolve` 第 4 步、第 5 节 `superseded[]`（写入方没读过时不取代）、第 11 节 `read_first` 一行相应写明。
- **04-contract-types 的 `Notice.schema_updated`**（与 04-contract 第 13 节 `notices`）：写明 `/web` 上不给。`Marks.possibly_affected` 与 `marks_summary.possibly_affected` 写明它们只按调用方本人记下的读算，`/web` 上不给。
- **12-artifacts/03-evaluation.md 第 1 节的表**：「所有者」一行拆成两行：经用户会话（命令行、API）照记在用户主体名下；经自己的网页会话不记。「保存时的试跑」一行写明：发起保存的是自己的网页会话时不记。第 6 节第一条「每条查询照常按 `sql` 的规则记读取」加上同样的例外（见第 1 节的表）。
- **13-web-viewer/02-sessions.md §1**（随浏览一章的规格 PR #1298 改）：第一条「读、写、确认、冲突裁决都记在用户主体名下」改成写、确认、冲突裁决记在用户主体名下，读按下一条；「网页会话的读取不做兜底的依据」一条写成「网页会话的读不进读取记录，`/web` 上也不拿调用方本人过去的读当作看过」（读取审计页与明确的 `as_of` 读取点照 `/v1`），删掉「网页会话自己的写入照常按它自己的读取兜底」那半句：`/web` 上 `ver`、`item_ver`、`sv` 都明确带上，没带的答 `read_first`，命令行先读过也一样；`since: "my_last_read"` 答 `read_first`（`no_read`）；`schema_updated` 与 `possibly_affected` 不给。§3 的表加读取记录、兜底与提示一行；§3 `confirm_url` 一行「签发它是 `/web` 上的 `GET` 唯一会写下的东西」改正（`GET /web/activity` 写 `activity_last_seen`）。
- **13-web-viewer/05-browsing.md 第 2、3 节**（随 #1298 写）：照这份决定写：浏览的读不记，也不拿过去的读当作看过；列表不带值；`item_ver` 只从详情拿到；读取审计页写明「这里不含你在查看界面里的查看」（第 4 节）；第 3 节的标记里去掉 `possibly_affected`，写明它在查看界面里不给；第 9 节「读」那一条的「否则不留任何痕迹」改正（`activity_last_seen`，服务器模式下签发 `confirm_url` 写的 `confirmations`）。
- **06-cli 8.3**「留痕是同一条边界」与「非交互地使用用户会话会留痕」两段：补上经 `/web` 读不留读取记录这一条（第 6 节）。
- **指南**：`docs/guide/04-architecture.md` 与 `docs/zh-CN/guide/04-architecture.md` 的不变量表 K10 一行（「契约里的每次读取操作都记下读到了哪些版本」），以及 `10-guarantees.md` 两版保证表里「读取留痕」一行，改成除租户自己的用户在自己的网页会话里发起的读之外（指南里其余讲读取记录的段落说的是连接实例，照旧成立）。
- **11-claims「读取记录与历史」**：加两条断言：一、经自己的网页会话的任何操作（读取操作，以及带读的写：`resolve` 答 `confirmation_mismatch`、试跑、`deletion_preview`）前后，`read_log` 与 `last_read` 都不变；`/web` 上命令行先读过同一项或同一张表时，不带版本的写与 `since: "my_last_read"` 仍答 `read_first`（`no_read`），写入碰到另一项的目标时写入方不算读过（`writer_had_read` 为 `false`）。二、除租户自己的用户的网页会话外，任何入口（`/v1` 的用户会话与连接实例、MCP、确认页）都没有办法让一次读不记。
- **决定记录 `viewer-and-artifacts.md` 第 4 节**：表下加一句指向这份决定（随这份决定一起加），并写明「被共享的账户查看」「所有者生成快照」两行不受它影响。

## 6. 残余

网页会话被盗用（服务器模式的 Cookie 被偷，或查看界面的页面被注入了脚本）时，被读走的数据不会出现在读取审计里。还能留下的痕迹只有调用记录，而且有条件：

- **服务器模式、部署方打开了调用记录**：部署方能看到「网页会话在某时调了哪些读操作」，看不到读到了什么；用户自己看不到这份记录。
- **服务器模式、没打开调用记录**，以及**本机模式**：除了 `activity_last_seen`（服务器模式下还有签发 `confirm_url` 时写的 `confirmations`），不留任何痕迹。本机模式的网页会话是页面内存里的短期令牌（13-web-viewer/03-local-access），只能经命令行给的一次性码换到。

还有一条不靠盗用的路：**本机模式下能用用户会话的程序**（例如带 shell 的 Agent）可以经 `saveslot open --print` 拿到一次性码、换到短期令牌，经回环口的 `/web` 读全部数据，不留读取记录；以前同样的程序走命令行读，至少记在用户名下。这没有扩大它能做的事：能用用户会话的程序本来就能直接读本机的库文件（06-cli 8.3 已经承认这类程序挡不住），但留痕少了一条，06-cli 8.3 照实写。

这比原来弱，可以接受，因为：

- 要重新验证的操作（签发连接实例、导出、改 slot 策略等）不在它的操作集合里，盗用者拿不到新的凭证，也拿不到导出文件。它逐页读，仍然能带走它看得到的数据；读取记录本来也拦不住这个，只是事后少了一份「读了什么」的记载。
- 作废链随登录走：在网页上退出、平台的退出通知、改口令、停用账户，网页会话随之作废（`viewer-and-artifacts` 第 2 节）；本机模式的短期令牌不续期，刷新页面或服务重启即失效。
- 页面被注入脚本的防线在别处：查看界面的内容安全策略不许内联脚本与 `eval`，存下的文字都放在不可信边界里渲染（13-web-viewer/01-origins）。读取记录从来不是这一条的防线，事后审计也追不回已经被读走的数据。

「网页会话只在查看界面的来源上有效」不算理由：它约束的是浏览器，持有 Cookie 的非浏览器客户端可以先取 CSRF 令牌、自己带上 `Origin` 发请求。它能保证的只是 `/v1` 不收网页会话（02-sessions §1）。

## 7. 没选的做法

- **照记，在读取记录里加一个标记区分「人在查看界面里看的」**：要改 `read_log` 的形状；审计照样被翻页塞满，只是能筛掉；三个用途还是用不上它。
- **只记打开 Artifact、不记浏览**：两者对三个用途的价值一样，分开记只会让规则更难讲清。
- **只不写、不管查**：同一个 actor 的命令行读会被 `/web` 拿去兜底、算 `my_last_read`、算 `schema_updated`（第 2 节末段），`/web` 上的保证就不成立。

## 8. 怎么验

- 网页会话调每一个读取操作（`catalog`、`query`、`history`、`sources`、`pending` 的列表与详情、`reads.list`、`connections.list`、`activity`、Artifact 的读取与求值），以及带读的其他操作（`artifact.update` 与 `artifact.restore` 的试跑、`artifact.health`、带 `check: true` 的 `artifact.get`、`deletion_preview`、答 `confirmation_mismatch` 的 `resolve`）前后，`read_log`、`read_log_rows` 与 `last_read` 都不变；PGlite 与 PostgreSQL、本机模式与服务器模式都测。
- 同一个 Artifact：由连接实例求值，记一条，读取来源是它；由自己的网页会话打开，不记；被共享的账户查看与生成快照照 `viewer-and-artifacts` 记。
- 命令行上用户会话的读照记，`my_last_read` 不受查看界面里的读影响。
- **命令行先读过**：命令行看过 `pi_X` 的详情之后，`/web` 上不带 `item_ver` 的 `resolve` 答 `read_first`；命令行 `query` 过一张表之后，`/web` 上 `history` 带 `since: "my_last_read"` 答 `read_first`（`no_read`）；命令行在旧 `sv` 读过之后结构升级，`/web` 上的调用不带 `schema_updated`；被改正的值在 `/web` 上不带 `possibly_affected`，`marks_summary` 也不计；`/web` 上带 `X-Task-Id` 不带版本的写答 `read_first`（`no_read`），不答 `task_mismatch`；**另一项被刷新而不被取代**：命令行看过 `pi_B` 的详情之后，`/web` 上处理 `pi_A`、而它的写入碰到 `pi_B` 的目标时，`pi_B` 被刷新（`writer_had_read: false`），不被取代；读取审计页与明确的 `as_of: {read}` / `as_of: {task}` 在 `/web` 上与 `/v1` 上一样作答。
- `/web` 上：看过一项的详情之后，不带 `item_ver` 的 `resolve` 答 `read_first`；带详情给的 `item_ver` 能处理它。
- **别的入口关不掉**：用户会话与连接实例在 `/v1` 上、MCP 上，以及确认页，带任何请求参数、请求头，读照记、兜底照查。
- `GET` 一项的详情时签发 `confirm_url`（服务器模式）只写 `confirmations`，不写读取记录。
- 服务器模式打开调用记录时，网页会话的请求照旧各有一条调用记录，路由名是 `web.` 加 `/v1` 路由名。

## 9. 落在哪里

- 规格：第 5 节列的各处，随代码的 PR 一起改。
- 实现：
  - 内核的调用上下文加一个标志（第 5 节 02-architecture §4）；带着它时，内核的读取路径不写读取记录、不进读取缓冲，兜底（`ver`、`item_ver`、`sv`）、`my_last_read`、`read_first` 的原因、写入碰到另一项的目标时的「写入方读过」（`writer_had_read` 恒为 `false`）都不查 `last_read` 与本人回执，`schema_updated` 与 `possibly_affected`（含计数）不算；读取审计页与明确的 `as_of` 读取点照旧。
  - 服务层只在凭证是租户自己的用户的网页会话时设它，取自解析出的凭证，不取自路径或请求的任何部分；服务层自己暂存的试跑读，带着它时也不记。
  - 测试按第 8 节。
