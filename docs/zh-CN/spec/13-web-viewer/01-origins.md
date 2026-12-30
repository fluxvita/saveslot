# SaveSlot · 网页查看界面 · 01 来源与打包

[English](../../../spec/13-web-viewer/01-origins.md) · 简体中文

## 1. 两个来源

查看界面与服务的页面**不同源**。

| | 查看界面的来源 | 服务来源 |
|---|---|---|
| 是什么 | 服务器模式：部署方另配的一个主机名（`SAVESLOT_WEB_ORIGIN`，[`../06-cli.md`](../06-cli.md) 4.1）。本机模式：单独的一个回环端口（[`03-local-access.md`](03-local-access.md)） | 现有的对外地址（服务器模式 `SAVESLOT_PUBLIC_URL`）；本机模式是 unix socket |
| 提供 | 查看界面的静态文件、`/web/…`、沙箱页与它的两个端点（`/s/…`，§3） | `/v1/…`、`/mcp`、`/oauth/…`、登录页、授权页、设备码验证页（下面的别名主机只提供其中令牌 API 那部分） |
| 不提供 | `/v1`、`/mcp`、`/oauth`、登录页、授权页、设备码页 | 查看界面的静态文件、`/web/…` |

- 同一个服务进程按 `Host` 区分两个来源（本机按监听区分）。`Host` 照请求原样取，不读 `X-Forwarded-Host`：反向代理要原样转发 `Host`。请求目标是绝对形式（`GET https://host/… HTTP/1.1`）时，主机由目标里的 authority 指明，这时不看 `Host`（RFC 9112 §3.2.2）：下面凡是比较 `Host` 的地方都改比这个 authority，目标与 `Host` 就不会指向两个不同的来源。authority 照原样比较，同 `Host`。绝对形式的目标本服务不可能是它的来源时（协议不是 `http` 或 `https`、带用户信息（空的也算）、authority 为空、或不是合法的 URL），不论查看界面开没开都答 400，`/health`、`/ready` 也一样。打开了查看界面时，`Host` 不是这两者之一的请求拒绝（421），只有 `/health`、`/ready` 不论 `Host`（容器探针与负载均衡器常用地址访问它们）；没打开时照旧，不看 `Host`，只与下面的别名主机比较。打开了查看界面时，带不止一个 `Host` 头（头名不分大小写）的请求答 400，照 RFC 9112 §3.2 的要求，只有 `/health`、`/ready` 除外：由哪一个指明来源，不该由服务去猜，也不该让前面的代理另作判断。两个来源必须是不同的主机名（或本机的不同端口）；配置得相同时服务拒绝启动。这两处比较有意不同：启动时的检查去掉主机名末尾的点再比，因为 `saveslot.example.com.` 与 `saveslot.example.com` 在 DNS 里是同一个名字；请求的 `Host` 则经 URL 规范化后再与各来源的主机名和端口比较：大小写折叠、省去该协议的默认端口，但保留末尾的点，所以末尾带点的 `Host` 两个来源都不是（421）。探针只认 `GET`：用 `HEAD` 做健康检查的负载均衡器得到 404。不带 `Host` 的 HTTP/1.1 请求在这一切之前就由 HTTP 解析器答 400，探针也一样；不带 `Host` 的 HTTP/1.0 请求，探针照常回答，其余在查看界面打开时答 421，目标是绝对形式的除外：它的主机由 authority 指明，按 authority 判断。目标的形式在读路径之前就分清：origin 形式（`/…`）照原样取路径，所以以 `//` 开头的是一个没有路由的路径（404），不会被当成主机；绝对形式见上；星号形式（`*`）只和 `OPTIONS` 一起用；其余的目标，或别的方法带 `*`，答 400。
- **为什么分开**：同源时，查看界面里被注入的脚本可以直接 `fetch()` 服务来源的页面（同源、带着 Cookie），读出授权页、设备码页上的一次性表单令牌、替用户提交；也可以 `window.open()` 这些页面，同源弹窗的页面由打开它的脚本控制。分成两个来源，浏览器的同源策略就挡住了：查看界面的脚本读不到服务来源的响应，查看界面的 Cookie 只属于它自己的主机。
- 查看界面不能把服务来源的页面嵌进自己（服务来源的页面一律 `frame-ancestors 'none'`），只能整页跳转过去、再跳回来。
- 托管部署本来就把自己的前端与服务放在不同的主机名上；关掉查看界面时（§2）不需要 `SAVESLOT_WEB_ORIGIN`。
- **只提供令牌 API 的主机**（`SAVESLOT_API_ALIASES`，[`../06-cli.md`](../06-cli.md) 4.1）：托管部署可以把自己的前端放在另一个主机名上，在浏览器里经那个主机上的同源路径访问服务（`https://app.example.com/kernel/…` 转发时带 `Host: app.example.com`），这样带 `Authorization` 的请求每次都省掉一次 CORS 预检。它把这个主机列为别名。不论查看界面开不开，`Host` 是别名的请求只在凭持有者令牌认证的路径上应答：`/v1/…`、令牌端点 `/oauth/token`、吊销令牌 `/oauth/revoke`，也就是登记的来源可以在浏览器里调用的那三处（[`../05-surfaces.md`](../05-surfaces.md) 第 13 节）。别的一律 421：授权页、设备码页、`/oauth/web`、登录页与登录的各个端点、`/mcp`、`/web/…`。`/health`、`/ready` 与在别的主机上一样应答。请求的 `Host` 与别名的比较同与服务来源的比较，协议取 `SAVESLOT_PUBLIC_URL` 的，并去掉末尾的点：`app.example.com.` 照样是别名 `app.example.com`，换个写法绕不开限制。别名不会把自己加进 `SAVESLOT_ALLOWED_ORIGINS`：同源的 `POST` 照样带 `Origin`，前端的来源仍要列在那里。启动时，每一项必须是浏览器在 `Host` 里会发的 DNS 主机名（各段由字母、数字与段中的连字符组成；不收通配，不收任何写法的 IP 地址，`0x7f000001` 这类也不收），可以带 1 到 65535 的端口；不能重复，也不能与 `SAVESLOT_PUBLIC_URL` 或（打开查看界面时）`SAVESLOT_WEB_ORIGIN` 的主机名相同（比较时去掉末尾的点，同上面启动时的检查）；不合时服务不启动。关掉查看界面时，`Host` 只与别名比较：别的主机照旧不看。
- **为什么别名不破坏两个来源的隔离**：两个来源防的是另一个来源上的脚本带着服务来源的 Cookie 读服务来源的页面。服务来源设的每个 Cookie 都只属于本主机，不带 `Domain`，浏览器不会把它发给别名主机，而别名主机上也没有那些页面。别名来源上的脚本只能调令牌 API，而令牌在哪儿都能用：别名不带来任何浏览器会自动带上的凭证。服务来源的哪个 Cookie 带了 `Domain`，就破坏了这一点，所以一个都不能带。

## 2. 打包与开关

- 查看界面构建成静态文件，随服务一起发布：npm 的入口包与容器镜像都带上它，版本与服务相同（[`../02-architecture.md`](../02-architecture.md) §11）。
- 配置项 `SAVESLOT_WEB`（[`../06-cli.md`](../06-cli.md) 4.1）：服务器模式缺省关；打开时必须同时给 `SAVESLOT_WEB_ORIGIN`。关掉时不提供查看界面的来源，`/web/…` 不存在。本机模式由 `saveslot open` 按需打开（[`03-local-access.md`](03-local-access.md)）。
- 托管部署关掉它、用自己的前端时，那个前端按现有做法经 `/v1` 调用（[`../05-surfaces.md`](../05-surfaces.md) §13 的 `SAVESLOT_ALLOWED_ORIGINS`），不受本目录网页会话的约束；是否采用网页会话，是托管方的选择。
- 所有页面是同一个应用的客户端路由；Artifact 的固定链接是查看界面来源上的 `/artifacts/{id}`，链接不随标题、slot 名、修订号变化。
- 可在链接片段里带显示选项，如 `#p.period=last_7_days`。只采用该 Artifact 已声明的选项值和时间预设。片段不改变固定地址、访问权限或保存的定义。没有网页会话时，登录往返带回整个片段，只有一次性码（`#code=…`，[`02-sessions.md`](02-sessions.md) §2.1）不带。
- **契约里 Artifact 的 `link`**（[`../04-contract-types.md`](../04-contract-types.md) §10）按下面的先后取：设了 `SAVESLOT_ARTIFACT_URL`（[`../06-cli.md`](../06-cli.md) 4.1）就用它，把其中的 `{id}` 换成 Artifact ID，托管部署用它指向自己的前端；否则查看界面打开时是 `SAVESLOT_WEB_ORIGIN` 加 `/artifacts/{id}`；都没有时不给 `link`。本机模式不给 `link`（回环端口每次启动可以不同，打开还要一次性码），MCP 与 CLI 在原处改写成 `saveslot open /artifacts/{id}`。`link` 的来源与查看界面的来源不同时（例如托管部署指向自己的前端），查看界面在 Artifact 详情的菜单里给出在那里打开的入口；相同或没有 `link` 时不给。
- **回执的 `link`**（写入回执与结构草稿回执，同一文件 5.1、5.3；[`../05-surfaces.md`](../05-surfaces.md) 第 6 节「回执里的链接」）指向 [`05-browsing.md`](05-browsing.md) §8 里这次涉及的 slot、表或记录的页面。按下面的先后取：设了 `SAVESLOT_VIEWER_URL`（[`../06-cli.md`](../06-cli.md) 4.1），就用它接上页面地址，如 `https://app.example.com/view` 加 `/slots/{slot_id}`，托管部署自己的前端提供 §8 的地址时用它；否则查看界面打开时，`SAVESLOT_WEB_ORIGIN` 接上页面地址；都没有时不给 `link`。本机模式不给 `link`，与 Artifact 一样（回环端口每次启动可以不同，打开还要一次性码）；回执把页面地址本身放在 `path` 里（回执里没有别处放表的 ID），MCP 与 CLI 写成 `saveslot open <path>`。这一版待处理事项没有 `link`。
- **链接只由配置与 ID 拼成。** 前段是上面的某项设置；其余是 §8 的地址，其中可变的部分只有 ID。名称、描述、标题、键、值以及其他存储的或调用方给的文本都不进链接，哪怕这段文本本身就是一个地址。所以链接写在不可信边界之外（[`../05-surfaces.md`](../05-surfaces.md) 第 5 节）。
- **`SAVESLOT_VIEWER_URL` 与 `SAVESLOT_WEB_ORIGIN` 不一致时**：回执的链接指向 `SAVESLOT_VIEWER_URL`，查看界面照旧在 `SAVESLOT_WEB_ORIGIN` 上提供（它的页面、登录与 `saveslot open` 都不变）。服务不检查 `SAVESLOT_VIEWER_URL` 那里的前端是否提供 §8 的地址，这由部署方负责。

## 3. 响应头

查看界面的页面：

- `Content-Security-Policy`：`default-src 'self'`；`script-src 'self'`（不允许内联脚本与 `eval`）；`style-src 'self'`；`img-src 'self' data:`；`connect-src 'self'`；`frame-ancestors 'none'`；`form-action 'self'`；`base-uri 'none'`；`object-src 'none'`。
- `X-Content-Type-Options: nosniff`、`Referrer-Policy: same-origin`、`Cross-Origin-Opener-Policy: same-origin`。
- 带构建哈希的静态文件 `Cache-Control: public, max-age=31536000, immutable`。浏览器连同当时的响应头一起保存它们，所以服务给这些文件的响应头一有变化，构建就把它们放进另一个目录；入口页 `index.html` 不带哈希，`Cache-Control: no-cache`，升级之后打开就拿到新版。哪些文件带构建哈希，以构建的清单为准（Vite 的 `.vite/manifest.json`，在隐藏名下，从不提供出去），绝不按文件名去猜：只有清单列出的文件是 `immutable`；其余文件，以及即使被列出的 `index.html`，都是 `no-cache`；没有清单或清单不成形时，所有文件都是 `no-cache`。清单只在启动时读一次：换了文件要重启；`/web/…` 的响应 `Cache-Control: no-store`、`Cross-Origin-Resource-Policy: same-origin`。
- `style-src` 不放 `'unsafe-inline'`：组件经 DOM 的样式接口（CSSOM）设置样式不受它限制，但不能写 `style` 属性字符串或内联 `<style>`；选图表与表格组件时要核对这一点。
- **沙箱页**（`/s/`，显示别人的 Artifact，[`../12-artifacts/07-public-links.md`](../12-artifacts/07-public-links.md) §8）的响应头与上面不同，只有它这样：内容安全策略另加 `sandbox allow-scripts allow-top-navigation-by-user-activation`，绝不加 `allow-same-origin`；各项里的 `'self'` 换成查看界面的来源，例如 `connect-src https://view.example.com`；不发 `Cross-Origin-Opener-Policy`；`Referrer-Policy: no-referrer`、`X-Robots-Tag: noindex`、`Cache-Control: no-store`。它没有来源，所以带构建哈希的静态文件与 `/s/` 的两个端点带 `Access-Control-Allow-Origin: *`，不带 `Access-Control-Allow-Credentials`，端点的错误回答也带；两个端点应答 `OPTIONS`，允许 `POST` 与 `Content-Type`；`/web/…` 与别的文件不带。
- **滚动升级时的静态文件**：新旧两个版本的进程同时在负载均衡之后时，新版入口页引用的文件可能落到旧进程上找不到（404）。
- **查看界面自己的文件没有加载出来，或者很久还没到时**，页面用中英文写明，并给出重新加载；它不自动重载。本机模式重载就要重新登录，正在编辑的内容也会丢。这段话写在入口页里，不靠脚本，也不靠样式表：它放在样式表之前，否则样式表卡住时它也显示不出来；样式表让它在最初几秒里不显示。重新加载保留地址里的片段，还没用掉的一次性码也就还在。之后才加载的图表文件没有加载出来时，写在那个图表自己的一格里（[`04-host-components.md`](04-host-components.md) §1）。

## 4. 渲染的边界

- 页面上显示的一切用户内容（slot、表、字段的名字与说明，记录的值，Artifact 的标题与文字，查询结果）一律按纯文本显示，不解释 HTML、Markdown、链接。
  - **只有记录的值有一个例外**：一个 `text` 值整个就是一个 `http://` 或 `https://` 地址，其中没有空白、反斜杠、用户名和密码时，它在表的页面和记录的页面上是指向这个地址的链接。链接的文字就是这个值本身。在记录的列表里只写网站：浏览器从地址里读出的主机名，别的文字写的域名用 `xn--` 形式，去掉前面的 `www.`。它从不是谁自己选的文字；指针停在上面显示完整地址。它在新标签页打开，带 `rel="noopener noreferrer"`，对方网站不会得知人从哪里来。一段较长文字里的地址不是链接，别的协议的地址也不是。页面从不自己打开或读取它。
- 不加载任何远程资源（字体、图片、图标、统计脚本）；图表与表格组件随应用一起打包。
- Artifact 的区块由渲染器画出，规则见 [`../12-artifacts/02-blocks.md`](../12-artifacts/02-blocks.md)；渲染器在组件包里，查看界面与别的宿主页面用同一份（[`04-host-components.md`](04-host-components.md)）。
