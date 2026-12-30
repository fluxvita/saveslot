# SaveSlot · 网页查看界面（目录）

[English](../../../spec/13-web-viewer/README.md) · 简体中文

**网页查看界面是定位里「App」这一面的实现**（[`../01-positioning.md`](../01-positioning.md)「分层与接入面」）：人在浏览器里看自己的 slot 与数据，完成只有人能做的环节。它随服务一起发布，本机与服务器模式都能用；托管部署可以关掉它，用自己的前端。

**写数据只经操作区块**：Agent 在 Artifact 里配好、人本人启用的操作区块能写数据（[`../12-artifacts/05-actions.md`](../12-artifacts/05-actions.md)）。除此之外界面不编辑表格单元格，不新增或删除记录：人要改别的，交代给 Agent。

为什么这样设计、哪些做法没选，见决定稿 [`../../process/decisions/viewer-and-artifacts.md`](../../process/decisions/viewer-and-artifacts.md)。本目录只写机制：界面在哪个来源、怎么登录、凭什么调用、本机怎么打开。页面、导航与视觉不在规格里。

## 做什么

| 类 | 内容 | 对应操作 |
|---|---|---|
| 浏览 | slot 与表、记录（分页、筛选、排序）、行的历史与来源、待处理事项、读取审计、连接实例 | `catalog`、`query`、`history`、`sources`、`pending`、`reads.list`、`connections.list` |
| 人的环节 | 确认、冲突裁决、回退；删除的预览、确认与撤回 | `resolve`、`deletion_preview`、`delete` |
| 跟随变化 | 一个位置之后发生了哪些操作、哪些表变了，让页面能提示可能有更新的数据 | `activity`（`feed`、`tables`） |
| 管理 | 吊销连接实例、改名、收窄 slot 范围；移除空 slot | `connections.revoke` / `update`、`slots.remove` |
| Artifact | 列出、打开、切换参数、调整版式（只改展示部分）、恢复修订、删除、健康检查 | `artifact.list`、`artifact.get`、`artifact.evaluate`、`artifact.update`、`artifact.restore`、`artifact.delete`、`artifact.health`（[`../12-artifacts/`](../12-artifacts/README.md)）；不含 `artifact.create` |
| 分享 | 按邮箱添加能看一个 Artifact 的人、公开、复制与更换链接、列出、移除；看别人分享来的 | `artifact.shares`、`artifact.share`、`artifact.share_preview`、`artifact.link`、`artifact.publish`、`artifact.reset_link`、`artifact.unshare`、`artifact.unpublish`、`shared.list`、`shared.open`（[`../12-artifacts/06-sharing.md`](../12-artifacts/06-sharing.md)、[`../12-artifacts/07-public-links.md`](../12-artifacts/07-public-links.md)）；只有服务器模式有 |
| 自己的名字 | 看、改、清掉给自己填的名字 | `tenants.list`、`tenants.rename`（[`05-browsing.md`](05-browsing.md) §13）；只有服务器模式有 |
| 在页面上写数据 | 启用与停用一个操作区块、记一条、在清单上改状态与字段、撤销本人刚写的 | `artifact.action_view`、`artifact.action_enable`、`artifact.action_disable`、`artifact.action_run`、`artifact.action_undo`（[`../12-artifacts/05-actions.md`](../12-artifacts/05-actions.md)） |

**先发布的范围**：上表的 Artifact、跟随变化、浏览与管理四行，之后加分享；人的环节里的处理待确认事项与按来源删除（[`05-browsing.md`](05-browsing.md)）；以及本目录的机制（两个来源、网页会话、本机访问、打包与开关）。

签发连接实例、放宽 slot 范围、改 slot 策略、导出这类高后果的操作，网页会话只能发起：服务端记下操作与参数，人在查看界面之外确认这一份之后才执行，结果也不回到查看界面（[`08-reverification.md`](08-reverification.md)）。分享 Artifact 不在其中，在分享的弹窗里直接生效（[`05-browsing.md`](05-browsing.md) §13）。

**不做**：编辑表格、新增或删除记录、新建 Artifact、改 Artifact 的查询（交给 Agent）；导入、日志校验与对拍（留在命令行）。

## 各份

| 文件 | 内容 |
|---|---|
| [`01-origins.md`](01-origins.md) | 两个来源、打包与开关、响应头、渲染的边界 |
| [`02-sessions.md`](02-sessions.md) | 网页会话：形态、操作集合、服务器模式怎么得到、作废、`/web` 与 `/v1` 的不同、存储、端点 |
| [`03-local-access.md`](03-local-access.md) | 本机模式：回环监听、一次性码、短期令牌 |
| [`04-host-components.md`](04-host-components.md) | 给宿主页面的组件：组件包管什么、接口、给宿主页面的保证与要求、版本与兼容 |
| [`05-browsing.md`](05-browsing.md) | 浏览与需要人做的步骤：读什么、读取记录、数据标记与背后的事项、不改数据、确认与裁决、删除、变化之后重读、页面地址 |
| [`06-styles.md`](06-styles.md) | 风格：一套风格由什么组成、从哪来、怎么切换、收进来要过什么 |
| [`08-reverification.md`](08-reverification.md) | 重新验证：要确认的操作、待确认的操作、命令行批准 |
