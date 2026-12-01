# 13 · 自部署

[English](../../guide/13-self-hosting.md) · 简体中文

这一章给要在自己的服务器上跑 saveslot 服务器模式的人：要准备什么、怎么起来、怎么建账户、Agent 怎么连、备份恢复要注意什么。自部署和我们的云服务是同一套代码、同一组配置项，差别见第 11 章第 1 节。

规格：[`../spec/02-architecture.md`](../spec/02-architecture.md) §9「租户与托管」（含「自部署的前提」）；命令与配置在 [`../spec/06-cli.md`](../spec/06-cli.md) §4.1「服务器自部署的运维命令」「服务器模式的配置」。

## 1. 要准备什么

| 要什么 | 说明 |
|---|---|
| saveslot | `npm install -g @fluxvita/saveslot`，或直接拉容器镜像 `ghcr.io/fluxvita/saveslot:<版本>`（linux/amd64 与 linux/arm64，每个版本随 npm 包一起发）。镜像启动即 `saveslot server start`，监听容器里的 `0.0.0.0:8080`，不带任何密钥与口令；[`deploy/compose.yaml`](../../../deploy/compose.yaml) 是它连同 PostgreSQL 跑在一台主机上的例子（默认用最新的发布版本，要用别的版本就设 `SAVESLOT_VERSION`）。要自己构建镜像，用 [`deploy/build-image.sh`](../../../deploy/build-image.sh) |
| PostgreSQL 18 | 每个用户一个 database，另有一个控制面库（存账户、凭证、租户目录与删除登记）。两者可以在同一个实例上 |
| 一个数据库角色 | 见下 |
| 对外地址 | Agent 和命令行连进来的 HTTPS 地址，例如 `https://saveslot.example.com`。TLS 由你前面的反向代理负责，saveslot 进程本身监听明文 HTTP |
| 能直连公网的出站连接 | 远程授权要从客户端自己的域名取回它的客户端文档（例如 ChatGPT 的），saveslot 只连公网地址。出站不能经过把域名解析成 `198.18.x.x` 这类保留地址的代理（fake-IP 模式），否则一律被拒 |
| 一处存密钥的地方 | 句柄签名密钥是一个文件，由你保管；放在只有运行 saveslot 的用户能读的位置，或用容器的 secret 挂进去 |
| 备份 | 控制面库与全部租户库要一起备份（第 5 节） |

### 数据库角色要哪些权限

saveslot 不需要超级用户。它用的角色要：

- 是控制面库的属主：`saveslot server init` 在里面建表。
- 有 `CREATEDB`，并能连上维护库（默认是 `postgres`）：每建一个用户，saveslot 就在实例上建一个 database，这个 database 归它所有。

```sql
CREATE ROLE saveslot LOGIN CREATEDB PASSWORD '…';
CREATE DATABASE saveslot_control OWNER saveslot;
```

所以有的托管 PostgreSQL（云厂商的数据库服务）用不了：只给一个库、不给 `CREATEDB` 的，第一版不支持。

**删除之后的明文残留，还要四项授权。** 隐私删除到期后，saveslot 要让数据库的文件里（包括预写日志）也搜不到被删的明文。最快的做法是原地清理，它要这个角色多几项授权，实例还要关掉预写日志段的复用：

```sql
GRANT pg_maintain TO saveslot;
GRANT pg_checkpoint TO saveslot;
GRANT EXECUTE ON FUNCTION pg_switch_wal() TO saveslot;
-- 由超级用户执行（或直接写进 postgresql.conf），再重载配置：
ALTER SYSTEM SET wal_recycle = off;
SELECT pg_reload_conf();
```

缺任何一项，saveslot 改用重建：在同一个实例里建一个新的 database，把这个用户的日志重放进去，再换掉、删掉旧的。重建慢得多，进行期间这个用户的数据不可写；而且它只清得掉这个用户的库：被删的原文还会留在实例的预写日志里，直到服务器回收旧日志段、新写入把它覆盖（取决于之后的写入量，不取决于时间），也会按托管方的保留期留在托管方的备份里。这两样 saveslot 无法强制，也无法核对，删除回执会如实写明（[决定稿](../process/decisions/residue-cleanup-managed-postgres.md)）。saveslot 启动时核对这几项，用的是哪一种、缺的是哪一项，`saveslot doctor` 会写明。托管的 PostgreSQL（云厂商的数据库服务）多半给不了这些授权，那就是重建。这几步作用于整个实例：切换日志段、检查点会影响同一实例上的别的数据库。

> 0.2.0 尚未提供隐私删除，所以这几项授权现在用不到，saveslot 也不核对它们；`saveslot doctor` 只检查本机模式，不报这一项。

## 2. 配置

服务器模式只读环境变量，不读本机模式的 `config.toml`。

| 变量 | 内容 | 例子 |
|---|---|---|
| `SAVESLOT_CONTROL_DATABASE_URL` | 控制面库 | `postgres://saveslot@db:5432/saveslot_control` |
| `SAVESLOT_CELL_DATABASE_URL` | 租户库所在的实例；库名写维护库 | `postgres://saveslot@db:5432/postgres` |
| `SAVESLOT_PUBLIC_URL` | 对外地址：`https://`，不带路径、不带末尾的 `/`（只在本机试跑、主机是回环地址时可以写 `http://`） | `https://saveslot.example.com` |
| `SAVESLOT_HANDLE_KEY_FILE` | 句柄签名密钥的文件：`server init` 生成它，之后 saveslot 只读不写 | `/run/secrets/saveslot-handle-key` |
| `SAVESLOT_LISTEN` | 监听地址，缺省 `127.0.0.1:8080` | `0.0.0.0:8080`（容器里） |
| `SAVESLOT_TRUSTED_PROXIES` | 你的反向代理的地址或网段，逗号分隔 | `127.0.0.1`；`10.0.8.0/24` |
| `SAVESLOT_ALLOWED_ORIGINS` | 可以在浏览器里直接调用 HTTP 接口的网页来源，逗号分隔；缺省为空，不允许任何网页跨源调用（`/mcp` 始终不允许） | `https://console.example.com` |
| `SAVESLOT_SETUP_URL` | 可选：你写给用户的接入说明页。设了，只拿到 MCP 地址的 Agent 能从 OAuth 元数据里找到它 | `https://saveslot.example.com/setup` |

**saveslot 缺省只听本机的回环地址。** 它只说明文 HTTP：要是缺省就听全部网卡，照着文档起一个没加防火墙的实例，网络上的人就能在明文里截到令牌。反向代理和 saveslot 在同一台机器上时，回环地址正好够用。在容器里跑时，反向代理在容器外面，要把 `SAVESLOT_LISTEN` 显式写成 `0.0.0.0:8080`，再只把这个端口交给反向代理（例如只映射到宿主机的 `127.0.0.1`）。

**生产部署不要在 `SAVESLOT_ALLOWED_ORIGINS` 里写 `http://localhost` 这类来源。** 写了，本机上任何一个开发中的网页都能跨源调用接口（虽然仍要令牌）。

**反向代理要配上 `SAVESLOT_TRUSTED_PROXIES`。** saveslot 只看得到反向代理连过来，请求真正从哪来，要靠代理写进 `X-Forwarded-For` 的地址；只有连接来自这里列出的代理时，saveslot 才信这个头。不配的话，所有人的请求在 saveslot 看来都来自代理这一个地址：一个人输错几次口令，按来源计数的登录失败限制就会挡住所有人。

代理的地址会在一个子网里变，或者前面还有一层 CDN 时，名单里写网段：负载均衡器所在的子网，加上 CDN 公布的出口网段。**名单里只能是你自己的代理。** 落在名单里的任何地址都能直接连到 saveslot、自己写 `X-Forwarded-For`，冒充任何来源；所以这些子网里不能有别的能连到 saveslot 的东西。`0.0.0.0/0` 这类盖住全部地址的写法 saveslot 不收。

**名单要随 CDN 公布的出口网段更新。** CDN 的出口网段会变；名单没跟上时，从新出口来的请求不再被跳过，来源会算成那个出口的地址。这是往安全的方向错（来源不会因此被伪造），但同一个出口后面的用户会共用一份按来源计的额度：登录失败的次数、设备码页的尝试次数都算在一起。

**动态客户端注册默认开。** 只在自己域名下放不了说明的宿主（Cursor 这类）靠它接入：宿主先调 `/oauth/register` 自动登记，再走授权。登记不写数据库，按来源限流；授权页把"授权后回到哪里"当作身份，权限默认勾上应用请求的那些。只在自己团队里用、宿主都支持客户端 ID 元数据文档的，可以设 `SAVESLOT_OAUTH_DCR=off` 关掉；关掉后已经授权的连接照常可用。登记出的客户端 ID 由句柄签名密钥派生的密钥签名，不按时间过期：签它的那把密钥还在文件里就一直认。有的宿主（例如 ChatGPT）每个连接只登记一次、之后一直用这个客户端 ID，不会自己重新登记。**从文件里去掉一把旧密钥是唯一让客户端 ID 失效的动作**：它签出的客户端 ID，没授权过或授权都已结束（被吊销、刷新令牌过期）的从此不认，这些宿主要在应用里删掉 saveslot 再加一次；授权还在用的不受影响。

限流在自部署上默认关。要按用户限流，设 `SAVESLOT_RATE_LIMIT`（每个用户每分钟的请求数），可另设 `SAVESLOT_RATE_BURST`（一次最多连着发多少个请求，缺省等于前者）。

**对外开放时，在反向代理上给 `/oauth/` 下的端点和登录页加按来源的限流。** `SAVESLOT_RATE_LIMIT` 按租户计，只管得到带令牌的请求；这些地址不用令牌就能访问，它管不到。

自部署用内置的本地账户登录，`SAVESLOT_IDENTITY_ISSUER`、`SAVESLOT_IDENTITY_LOGIN_URL`、`SAVESLOT_IDENTITY_KEYS_FILE` 这三个变量不用设：它们是我们的云服务接自己的账户系统用的（外部登录）。三个要么全设、要么全不设；只设了一部分，saveslot 拒绝启动，不会悄悄回到本地账户。

连接串里的口令最好经 PostgreSQL 的口令文件（`.pgpass`）或容器的 secret 提供，不写进变量本身。

**句柄签名密钥**由 `server init` 写到 `SAVESLOT_HANDLE_KEY_FILE` 指的位置（那个目录要已经存在），之后 saveslot 只读它，所以可以按只读挂载。本地账户登录页上的表单也用它派生出的密钥签名，所以一个进程发出的登录表单交给另一个进程也收得下。saveslot 不会自己轮换它。最简单的换法是一次换掉整个文件再重启，代价是换之前发出去的翻页句柄、删除确认、还没提交的登录表单都失效，调用方重新取一次即可。

不想让已经发出去的东西失效，就分两步换。文件里有哪几把密钥，是各进程必须一致的设置之一（见下面「各进程必须一致的设置」），所以每一步都要停下所有进程再启动：
1. 往文件里加一把新密钥，把 `current` 指向它，旧的留着。之后签发用新的，第一步之前签发的照样验得过。
2. 等一小时（翻页句柄的有效期，登录表单只有 30 分钟），去掉旧的。去掉之前想一下动态注册的宿主：旧密钥签出、授权已经结束的客户端 ID 会随之失效（见上面「动态客户端注册默认开」一段），不急着去掉就一直留着，留着不影响新签发。

**各进程必须一致的设置。** 这几项各进程必须相同：`SAVESLOT_TRUSTED_PROXIES`、`SAVESLOT_PUBLIC_URL`、`SAVESLOT_ALLOWED_ORIGINS`、登录方式（外部登录的签发方、登录地址与公钥）、句柄签名密钥文件里有哪几把密钥、租户库在哪台 PostgreSQL 上。saveslot 把它们的哈希记在控制面库里，启动时比对。租户库的那台服务器按它的系统标识认；从生产集群克隆出来的集群（物理备库、`pg_basebackup` 的副本）标识与生产的相同，所以指纹分不出一个指向克隆的进程和指向生产的进程，测试环境别用生产的克隆接生产的控制面库。现在一个部署只跑一个进程，改了其中一项，下一次启动会记下新的，并在服务日志里写一条 `config_fingerprint_changed`，只带改了的项名。

**升级到改了控制面库格式的版本时，要停下所有进程。** 控制面库的格式不随滚动更新改：先停服务、给控制面库做一份快照，再用新版本 `server start`（或 `server init`），它会先把控制面库升上来，服务日志里逐步记 `control_upgrading`、`control_upgrade_step`、`control_upgraded`。

挂载时注意权限：saveslot 拒绝对"其他人"开放的密钥文件。Kubernetes 的 secret 卷默认是 0644，会被拒绝，要把 `defaultMode` 设成 0440（容器里的用户读不到时再配 `fsGroup`）；Docker 的 secret 照宿主机上那个文件的权限，在宿主机上把它设成 0600 或 0640。

**健康检查指向 `/ready`。** 负载均衡器的健康检查、容器的就绪探针都问 `GET /ready`（不需要令牌）：进程就绪时回 200，启动中、停止中、失败时回 503。镜像自带的健康检查已经指向它。`/health` 在任何状态下都回 200，只在响应体里报状态，不适合给负载均衡器用。

**停止要给够时间。** saveslot 收到终止信号之后先照常服务 `SAVESLOT_SHUTDOWN_DRAIN` 秒（缺省 10），让负载均衡器把它摘掉；再等进行中的请求做完，至多 `SAVESLOT_SHUTDOWN_TIMEOUT` 秒（缺省 30）；最后至多 10 秒关掉租户、放锁。容器的终止宽限期不要短于这三段之和：Kubernetes 默认的 `terminationGracePeriodSeconds` 是 30 秒，按缺省值要设到 50 秒以上；`docker stop` 默认只等 10 秒，用 compose 的 `stop_grace_period` 加长（[`deploy/compose.yaml`](../../../deploy/compose.yaml) 里已写）。宽限期一到，进程被强行结束，还没落盘的读取记录随之丢失。

**更新时先停后起。** 一个控制面库上同时只能有一个服务进程在运行：新进程要等旧进程放掉"服务器在运行"的锁才起得来，取不到时以退出码 7 退出、由进程管理器再拉起。所以更新时先停旧的、再起新的（Kubernetes 用 `Recreate`），不要用滚动更新。

**数据库的连接数要够。** 每个打开的租户占一条数据库连接，一个进程同时至多打开 `SAVESLOT_TENANT_CONNECTIONS` 个（缺省 50），一个租户空闲 `SAVESLOT_TENANT_IDLE` 秒（缺省 300）后关掉；满了先关空闲最久的，没有空闲的，请求等一会儿，等不到回「暂时忙、稍后重试」。每个进程另有 4 条不计入这个上限的连接：控制面库一条，建租户用两条（建库、新库各一条），删库一条。建租户与删库在一个进程里各一次一个：很多人同时首次登录时排队，等不到的请他们稍后再登录一次。每个进行中的导入再用 2 条。所以要满足：

`SAVESLOT_TENANT_CONNECTIONS × 进程数 + 4 × 进程数 + 同时进行的导入数 × 2 ≤ 可用的连接数`

可用的连接数是 PostgreSQL 的 `max_connections` 减去 `superuser_reserved_connections`、`reserved_connections` 和你自己运维要用的。默认的 `max_connections` 是 100，按缺省值跑一个进程够用；用户多、要调高上限时，先调高 `max_connections`。

## 3. 初始化与账户

```
$ saveslot server init --user alice
```

建控制面库的表、生成句柄签名密钥、建第一个账户和它的数据。口令从终端读（不回显，输两遍）；没有终端时用 `--password-file <路径>`，取文件的第一行，文件要是普通文件、其他人没有任何权限（例如 `chmod 600`）。命令行参数里不接受口令：参数会进 shell 历史与进程列表。重复执行是安全的：已经做过的步骤不再做。

账户由你用命令管理，saveslot 不开放注册：

| 做什么 | 命令 |
|---|---|
| 加一个账户（同时为它建一份独立的数据） | `saveslot server user add <名字>` |
| 列出账户：名字、状态、租户 ID（第 5 节恢复一个租户时用到） | `saveslot server user list` |
| 停用一个账户：停用期间，它的登录和它给 Agent 签发的全部连接都用不了；数据不动，什么也不吊销 | `saveslot server user disable <名字>` |
| 重新启用：登录和连接原样恢复 | `saveslot server user enable <名字>` |
| 改口令：它现有的登录与用户会话立即作废；它给 Agent 签发的连接不受影响 | `saveslot server user passwd <名字>` |

## 4. 接 Agent 与命令行

人在自己的电脑上用 `saveslot login --profile <名字> --server <对外地址>` 登录，它把这台服务器登记成一个 profile；之后的命令和本机模式一样，加 `--profile <名字>` 指向这台服务器（第 11 章第 5 节"服务器模式的上手"）。Agent 的宿主走远程 MCP，地址是 `<对外地址>/mcp`，授权走 OAuth（第 11 章第 2 节「服务器模式怎么接」）。

## 5. 备份与恢复

- **要一起备份的**：控制面库，以及全部租户库。控制面库里有删除登记与高水位：恢复一份旧的租户库时，恢复流程要按它们把备份之后删掉的内容再删一遍（第 11 章第 6 节「恢复之后为什么要走恢复流程」）。这一版还做不到这一步：删除登记里有某个租户的条目时，`server restore` 拒绝恢复这个租户，什么都不改（退出码 5）。
- **恢复一个租户**：先停服务器；只把这个租户的库从备份放回，**控制面库不放回**；运行 `saveslot server restore --tenant <租户>`（用本地账户的，也可以写 `--user <账户名>`，不用先查租户 ID）；再启动服务器。服务器在运行时这条命令什么都不做。没走这条命令就换了库的，按设计 saveslot 打开它时会发现，拒绝对外服务并提示运行这条命令。0.2.0 里能发现的只有日志末尾低于高水位的情形，而高水位只在关闭租户时推进；发现时对这个租户的请求答 `internal`，回复里不提这条命令。
- **控制面库也丢了**：只能连它一起从备份放回，这是灾难恢复：备份之后的删除登记、账户与凭证的变化都随之丢失，恢复流程补不回来。所以控制面库要比租户库备份得更勤、存得更稳。

## 6. 看用量：调用记录

想知道哪个租户今天用了多少次、是哪个客户端、写入有多少真的生效，打开调用记录：配置里加 `SAVESLOT_CALL_RECORDS=on`（默认关）。之后每次调用结束，服务器在标准输出上多写一行 JSON，带 `"record": "call"`；原来按请求的那一行照旧，没有这个字段，两种行靠它分开。saveslot 不把它发到任何地方，用你已有的日志收集（systemd 的日志、容器的日志驱动）取走就行。字段见 [规格 02 §9「调用记录」](../spec/02-architecture.md)。

- **一次调用一条**：`/v1` 上一个请求一条，`/mcp` 上一次工具调用一条。没通过认证的请求不出。`/v1` 上通过了认证、路径是一条已有路由的应答都带 `Saveslot-Call` 头（没通过认证的 401、服务还没就绪时的 503、不存在的路径不带），值就是那条记录的 `call`：用户报问题时让他给这个值，就能找到对应的那一条。
- **去重**：同一条被收了两次，`call` 一样。同一次写入重发了几次，就有几条：一条 `effect: "appended"`，其余 `replayed`，它们的 `tenant`、`restores`、`seq` 相同。
- **数生效的写入**：取 `effect` 是 `appended` 或 `replayed`、`status` 是 `saved` 的记录，按（`tenant`、`restores`、`seq`）去重后数条数。把 `replayed` 算进去是有意的：提交之后、记录写出之前进程退出，第一条就丢了，重发得到的那条 `replayed` 补上了它。
- **它是观测，不是账本**：日志收集停下来不读时，待写的记录到了上限就丢掉，调用不等它；丢了的条数每分钟在标准错误上报一次（`call_record_failed`）。要不多不少的数，以租户自己的日志为准。
- **它不含内容，但它是关于人的数据**：一串记录就是一个人在一个固定代号下的活动。留多久你来定；删除一个租户时，已经收走的记录里还会有它的 ID。

## 7. 从 0.1.0 升到 0.2.0

照第 2 节「更新时先停后起」换上 0.2.0 即可。用 [`deploy/compose.yaml`](../../../deploy/compose.yaml) 的，设 `SAVESLOT_VERSION=0.2.0`（不设时用文件里写的默认版本）。部署方要做的和要知道的：

- **不迁移数据。** 租户库的存储格式、控制面库和授权数据的格式都没变，0.2.0 直接打开 0.1.0 的库。另外，0.2.0 起本机模式在原地升级存储格式之前会先把数据备份到 home 旁边；这次格式没变，所以不会触发。
- **数据库连接有了上限，这是升级的主要理由。** 0.1.0 不限制一个进程同时打开多少个租户：每个打开的租户占一条数据库连接，空闲 5 分钟才关掉，几分钟里活跃过的用户一多，连接数就跟着涨，直到 PostgreSQL 的 `max_connections` 用完，之后的请求报内部错误。0.2.0 一个进程同时至多打开 `SAVESLOT_TENANT_CONNECTIONS` 个（缺省 50），空闲 `SAVESLOT_TENANT_IDLE` 秒（缺省 300）后关掉，满了回「暂时忙、稍后重试」。升级前按第 2 节「数据库的连接数要够」核一遍：每个进程占「上限 + 4」条，进行中的导入每个再加 2 条。
- **就绪探针与停机。** 新增 `GET /ready`，负载均衡器和容器的健康检查改问它；停机分三步，容器的终止宽限期要盖住（第 2 节「健康检查指向 `/ready`」「停止要给够时间」）。
- **调用记录**：新增，默认关，要看用量时设 `SAVESLOT_CALL_RECORDS=on`（第 6 节）。
- **动态客户端注册**：新增，默认开，Cursor 这类宿主可以直接走授权接入；不想要时设 `SAVESLOT_OAUTH_DCR=off`（第 2 节）。不新增表，授权数据的格式不变。
- **翻页位置。** `query` 翻页时给出的位置在 0.2.0 里多带了第一页的 `total`。0.1.0 给出的位置 0.2.0 照样认，后面的页重新数一次 `total`；反过来，0.2.0 给出的位置 0.1.0 不认，按格式不对拒绝，调用方从第一页重新读。`history` 的 `as_of` 和带 `until` 的 `changes` 给出的位置，0.2.0 还可能带首页那一刻的日志位置，0.1.0 同样不认。这些只有退回 0.1.0 时才会遇到。另外，0.2.0 起，首页之后这个租户里有删除被确认或撤回时，之前给出的翻页位置会过期（`handle_expired`，原因 `deletion_changed`），从第一页重读；这一版不开放删除，所以还遇不到。

