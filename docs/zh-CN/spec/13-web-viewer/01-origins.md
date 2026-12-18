# saveslot · 网页查看界面 · 01 来源与打包

[English](../../../spec/13-web-viewer/01-origins.md) · 简体中文

## 1. 两个来源

查看界面与服务的页面**不同源**。

| | 查看界面的来源 | 服务来源 |
|---|---|---|
| 是什么 | 服务器模式：部署方另配的一个主机名（`SAVESLOT_WEB_ORIGIN`，[`../06-cli.md`](../06-cli.md) 4.1）。本机模式：单独的一个回环端口（[`03-local-access.md`](03-local-access.md)） | 现有的对外地址（服务器模式 `SAVESLOT_PUBLIC_URL`）；本机模式是 unix socket |
| 提供 | 查看界面的静态文件、`/web/…` | `/v1/…`、`/mcp`、`/oauth/…`、登录页、授权页、设备码验证页（下面的别名主机只提供其中令牌 API 那部分） |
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
- **契约里 Artifact 的 `link`**（[`../04-contract-types.md`](../04-contract-types.md) §10）按下面的先后取：设了 `SAVESLOT_ARTIFACT_URL`（[`../06-cli.md`](../06-cli.md) 4.1）就用它，把其中的 `{id}` 换成 Artifact ID，托管部署用它指向自己的前端；否则查看界面打开时是 `SAVESLOT_WEB_ORIGIN` 加 `/artifacts/{id}`；都没有时不给 `link`。本机模式不给 `link`（回环端口每次启动可以不同，打开还要一次性码），MCP 与 CLI 在原处改写成 `saveslot open /artifacts/{id}`。

## 3. 响应头

查看界面的页面：

- `Content-Security-Policy`：`default-src 'self'`；`script-src 'self'`（不允许内联脚本与 `eval`）；`style-src 'self'`；`img-src 'self' data:`；`connect-src 'self'`；`frame-ancestors 'none'`（Artifact 页在设了 `SAVESLOT_WEB_FRAME_ANCESTORS` 时是它所列的来源，§3.1）；`form-action 'self'`；`base-uri 'none'`；`object-src 'none'`。
- `X-Content-Type-Options: nosniff`、`Referrer-Policy: same-origin`、`Cross-Origin-Opener-Policy: same-origin`。
- 带构建哈希的静态文件 `Cache-Control: public, max-age=31536000, immutable`；入口页 `index.html` 不带哈希，`Cache-Control: no-cache`，升级之后打开就拿到新版。哪些文件带构建哈希，以构建的清单为准（Vite 的 `.vite/manifest.json`，在隐藏名下，从不提供出去），绝不按文件名去猜：只有清单列出的文件是 `immutable`；其余文件，以及即使被列出的 `index.html`，都是 `no-cache`；没有清单或清单不成形时，所有文件都是 `no-cache`。清单只在启动时读一次：换了文件要重启；`/web/…` 的响应 `Cache-Control: no-store`、`Cross-Origin-Resource-Policy: same-origin`。
- `style-src` 不放 `'unsafe-inline'`：组件经 DOM 的样式接口（CSSOM）设置样式不受它限制，但不能写 `style` 属性字符串或内联 `<style>`；选图表与表格组件时要核对这一点。
- **滚动升级时的静态文件**：新旧两个版本的进程同时在负载均衡之后时，新版入口页引用的文件可能落到旧进程上找不到（404）。查看界面加载自己的文件失败时整页重载一次；仍失败就提示稍后再试。

### 3.1 由部署方指定的宿主嵌入

默认查看界面的任何页面都不能放进框里（`frame-ancestors 'none'`，服务器的每个页面都带 `X-Frame-Options: DENY`）。部署方要在自己的宿主应用（例如控制台）里显示 Artifact 时，在 `SAVESLOT_WEB_FRAME_ANCESTORS` 里列出宿主的来源（[`../06-cli.md`](../06-cli.md) 4.1）：

- **不设**：响应头同上，一字不变。
- **设了**：只有 Artifact 页（`GET /artifacts/{id}`，即入口页）的 `frame-ancestors` 换成所列的来源、不再是 `'none'`，并且不发 `X-Frame-Options`（它写不了来源名单）。查看界面的其他页面与文件、`/web/…` 的所有响应，以及**服务来源的所有页面**（授权、同意、登录页，`/oauth/web`）照旧 `frame-ancestors 'none'` 与 `X-Frame-Options: DENY`：凭证从不在框里输入。
- **写法**：用逗号分隔的来源，每个是 `https://host` 或 `https://host:port`，不带路径、不收通配、不收关键字（`'self'`、`*`）；其他写法都算格式不对，服务器不启动。只在服务器模式、且 `SAVESLOT_WEB=on` 时有效；属于各进程相同的配置。
- **只有与查看界面同站点的宿主能在框里带上会话**：网页会话的 Cookie 是 `SameSite=Strict`（02-sessions §2.2），跨站点宿主里的框不带会话、也登不上。这一版不支持跨站点的宿主；这个设置不核对所列来源的站点，名单是部署方自己的。
- **点击劫持**：放进框里的页面可能被宿主盖住，诱导人点到本不想点的东西。约束它的是：
  - 只有部署方列出的来源能嵌，而且只能嵌 Artifact 页；名单就是安全边界，宿主自身被入侵不在这里防护的范围内；
  - 输入凭证、授予访问的页面从不放进框里，从框里登录在顶层窗口完成（02-sessions §2.1）；
  - 撤不回的操作在框里的页面上保留它的确认步骤，嵌入模式也一样：没有哪个地址参数能跳过它，确认框是查看界面自己的，从不由宿主提供。人在那里能做的改动（布局、删除 Artifact）与顶层窗口相同。

### 3.2 嵌入模式

`/artifacts/{id}?embed=1` 显示不带查看界面顶栏（品牌、语言、账户、登出）的 Artifact 页，放进宿主自己的界面里。嵌入模式下，`theme=light` 或 `theme=dark` 设配色，`lang=` 设查看界面有的一种语言（认不出的值不理），让框与宿主一致；不在嵌入模式时两者都不理。页面上其余部分照旧：页头（标题、说明、参数、带刷新的「数据截至」、「编辑布局」、`···` 菜单）、区块与抽屉。嵌入模式不改任何响应头：页面能不能被嵌，只由 `SAVESLOT_WEB_FRAME_ANCESTORS` 决定。

## 4. 渲染的边界

- 页面上显示的一切用户内容（slot、表、字段的名字与说明，记录的值，Artifact 的标题与文字，查询结果）一律按纯文本显示，不解释 HTML、Markdown、链接。
- 不加载任何远程资源（字体、图片、图标、统计脚本）；图表与表格组件随应用一起打包。
- Artifact 的区块由渲染器画出，规则见 [`../12-artifacts/02-blocks.md`](../12-artifacts/02-blocks.md)。
