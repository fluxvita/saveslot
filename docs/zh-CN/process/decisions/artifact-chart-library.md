# 决定：Artifact 图表渲染采用 ECharts 6（Canvas + richText）与原生 React/CSS 混合方案

> 已实施（2026-12-17；#858 合入，随 #607 进 `main`；本记录整理 #479 的图表库选型依据与同源合成数据对比结论）。不改操作契约、事件格式或 K1–K14；0.5.0 锁定 `echarts@6.1.0`，不更换图表库。

## 1. 要解决什么

Artifact 查看界面（[`viewer-and-artifacts.md`](viewer-and-artifacts.md)）需要在浏览器中稳定绘制 [`02-blocks.md`](../../spec/12-artifacts/02-blocks.md) 定义的全部图形类区块：

- 7 种 `chart.kind`：`line`、`area`、`bar`、`stacked_bar`、`hbar`、`donut`、`scatter`；
- 5 种数据可视化/布局型区块：`goals`、`calendar`、`board`、`spans`、`funnel`（以及 `table.bar_column` 比例条）。

这些渲染必须同时满足查看界面的四条硬性边界（[`01-origins.md`](../../spec/13-web-viewer/01-origins.md) §3–§4、[`02-blocks.md`](../../spec/12-artifacts/02-blocks.md) §3 & §8）：

1. **严苛 CSP**：响应头固定为 `script-src 'self'; style-src 'self'`，无 `'unsafe-inline'`、无 `eval`/`new Function`。任何在运行时拼出 `<style>` 元素或带内联 `style="..."` HTML 悬停框的图表库都会直接被浏览器拦截。
2. **不可信内容纯文本防注入**：查询结果、列名、标题与图例文字都视为不可信文本，绝不可经 `innerHTML` 或富文本标签解析。
3. **离线自包含与首包体积**：全部静态文件随 npm 包与容器镜像分发，禁止外链字体、CDN 脚本或远程图标；列表页与不含复杂图表的 Artifact 不应为整套图表引擎买单。
4. **一致的数据语义与响应式**：`line`/`area` 缺失点断线不补零（`connectNulls: false`），支持 `highlight_column` 离群高亮、`band` 常量及按行变化参考区间、`donut`/`hbar` 超 6 类归并「其他」、`donut` 截断拒画、浅/暗双主题无缝切换，以及 `390px` 手机端零整页横向溢出。

## 2. 候选方案在同源合成数据上的对比

我们在覆盖健康（带参考区间与离群高亮的日折线/面积图、目标进度、习惯日历）、记账（堆叠柱、排序横条、占比环图、带比例条明细表）与 CRM（日期/数值散点、阶段漏斗、阶段区间、看板）的同一组合成数据上，评估了五种技术路线：

| 维度 | ECharts 6.1.0 + 原生 React/CSS 混合（选定） | Chart.js 4（Canvas） | Recharts（React + SVG） | uPlot（Canvas） | 全量手写 SVG / CSS |
|---|---|---|---|---|---|
| 7 种 `chart.kind` 覆盖 | 原生覆盖全部 6 种坐标/环图；`hbar` 与布局型区块交由原生 React/CSS | 覆盖 6 种，但参考区间（尤其按行变化带）需额外插件或自定义绘制 | 覆盖 6 种，但时间轴散点与多系列避让较弱 | 专注时间序列折线，不含堆叠柱、环图、多维散点 | 需全部自研 |
| 严苛 CSP（`style-src 'self'`） | **完全合规**：Canvas 渲染 + `tooltip.renderMode: "richText"` 绘在画布内，零内联 `style` HTML | Canvas 本体合规；默认外置 HTML tooltip 需改写成自定义 canvas 或纯 CSSOM 实现 | **高风险**：默认 `<Tooltip>` 与容器常写入内联样式属性或动态注入样式，需大量改造 | 默认图例与悬停框为 DOM 元素，需自写受控渲染以避开内联样式 | 完全可控 |
| 不可信文本防注入 | Canvas `richText` 经 `escapeRichText` 转义 `{`、`|`、`}` 后纯文本绘制，无 HTML 解释 | 需自行保证自定义 tooltip 仅走 `textContent` | React 文本节点安全，但自定义 formatter 需防 HTML 拼接 | 同左 | React 纯文本安全 |
| `390px` 窄屏与长标签 | `hbar` 改用原生上下分层彻底避免轴标签截断；ECharts 配合 `ResizeObserver` + `hideOverlap` + 窄屏图例左对齐 + `confine: true` | 水平柱状图长中文标签易压缩绘区；自动避让与窄屏多系列图例控制较弱 | 窄屏 SVG 标签容易互相重叠，缺少开箱即用的 `hideOverlap` 与 `confine` | 窄屏时间轴需手动定制刻度算法 | 坐标轴避让、悬停命中与参考带维护成本极高 |
| 打包体积与懒加载 | 按需导入 `echarts/core` 并用 `React.lazy` 独立拆包；主包不受影响（本仓实测见 §3.2） | 基础库较轻（未在本仓同口径构建实测），但补齐参考带、时间适配器与自定义悬停后体积与复杂度上升 | 依赖 `d3-*` 子包（未在本仓同口径构建实测），难以与纯逻辑解耦拆包 | 核心体积最小（未在本仓同口径构建实测），但无法覆盖全部图种，仍需引入第二套图表库 | 零第三方依赖，但自研代码量与缺陷面持续膨胀 |

> 注：本表对 ECharts 6.1.0 以外的候选库仅做 CSP 合规性、图种覆盖与 API 能力的定性评估，未在本仓 Vite 构建管线中单独打包测算具体 gzip 字节数；ECharts 6.1.0 的实际构建产物大小见 §3.2 实测数据。

## 3. 决定与工程实现边界

选定 **ECharts 6.1.0（按需引入 + Canvas + `richText`）与原生 React/CSS 混合架构**，实装于 `packages/web/src/blocks/`，视觉表现记录在 [`packages/web/visual-spec.md`](../../../../packages/web/visual-spec.md)：

> 注：这些代码后来随 Artifact 组件包搬到了 `packages/ui/src/blocks/`（下文的 `src/blocks/…` 都在那里），区块格式的测试是 `packages/ui/src/blocks-format.test.ts`；为什么拆出组件包见决定记录 [`web-parts-for-host-consoles.md`](web-parts-for-host-consoles.md)。下文保留决定当时的写法。

### 3.1 渲染分工

- **懒加载 ECharts 6（`src/blocks/ChartBlocks.tsx` + `src/blocks/echarts-setup.ts`）**：负责 `line`、`area`、`bar`、`stacked_bar`、`scatter`、`donut`。
  - 通过 `echarts/core` 仅注册 4 种图（`LineChart`、`BarChart`、`PieChart`、`ScatterChart`）、4 个组件（`GridComponent`、`LegendComponent`、`MarkAreaComponent`、`TooltipComponent`）与 `CanvasRenderer`。
  - `ArtifactBlocks.tsx` 通过 `React.lazy(() => import("./ChartBlocks.tsx"))` 异步加载，纯配色、刻度与转义函数独立在 `chart-theme.ts`（零 ECharts 依赖），确保列表页与不含笛卡尔/环图的 Artifact 不触发图表块下载。
- **原生 React/CSS（`src/blocks/NativeChartBlocks.tsx` + `src/blocks/DataBlocks.tsx`）**：负责 `hbar`、`funnel`、`goals`、`calendar`、`board`、`spans`。
  - `hbar` 将类别名与数值置于进度条上方，在 `390px` 手机端和长中文类别名下零截断、零横向溢出，并支持前 6 项排序与「其他（N）」归并、离群高亮。
  - `funnel` 以居中阶梯条呈现正值阶段，零值/空值优雅退化为细线与说明文字。
  - `calendar` 按周列自适应格宽（`10px–18px`），严格区分 `0`（浅色底）与 `null`/无行日期（虚线空框），宽跨度只在块内横滑并默认滚至最新一周。

### 3.2 严苛 CSP 与安全落地细节

- **零 HTML 悬停框**：全部 ECharts 实例显式使用 `renderer: "canvas"`、`tooltip.renderMode: "richText"`、`tooltip.confine: true` 与 `animation: false`（避免切换主题/截图闪烁，同时稳定通过静态与端到端 CSP 检查）。
- **防 ZRender 富文本样式注入**：`chart-theme.ts` 中的 `escapeRichText` 在 `{`、`|`、`}` 旁插入零宽空格（`\u200B`），阻断查询值中的 `{style|text}` 语法被 ECharts 解析为富文本样式（由 `packages/web/src/blocks-format.test.ts` 覆盖）。
- **构建产物实测体积**（`vite v8.3.8`，`pnpm --filter @fluxvita/saveslot-web build`，写入 `dist/app/` 与 `.vite/manifest.json`）：
  - 入口与主应用包（`index-*.js`，含 React 19、查看器壳、原生区块与 `hbar`/`funnel`）：`333.62 kB`（gzip `100.85 kB`）；
  - 样式包（`index-*.css`）：`37.61 kB`（gzip `7.73 kB`）；
  - 懒加载图表块（`ChartBlocks-*.js`，含树摇后的 `echarts@6.1.0`）：`586.85 kB`（gzip `198.49 kB`），带内容哈希供长期不可变缓存（[`01-origins.md`](../../spec/13-web-viewer/01-origins.md) §3）。
- **已验证的数据语义**：`line`/`area` 强制 `connectNulls: false` 保留缺失断点；自研 `computeNiceYAxis` 对齐整洁刻度；`resolveBand` 同时支持常量 `markArea` 与按行变化的动态参考带；`donut` 遇 `truncated: true` 直接拒画并提示占比不完整。

## 4. 没有选的方案

- **全量 ECharts（把 `hbar`、`funnel`、`calendar`、`spans` 也交由 ECharts 绘制）**：水平条形图在 `390px` 下长标签会严重挤占绘区；日历热力图难以精确控制无行日期的虚线框与自动滚至最新周；且全量引入 `CalendarComponent`、`VisualMapComponent`、`FunnelChart` 会进一步推高图表块体积。
- **Chart.js 4**：需要额外适配层处理时间轴、按行变化参考带与严苛 CSP 下的纯 Canvas tooltip，复杂场景下反而增加了自维护代码。
- **Recharts**：基于 SVG 与 DOM tooltip，既与 `style-src 'self'` 严苛 CSP 冲突面大，又在窄屏标签避让、散点时间轴和大量数据点性能上弱于 Canvas 方案。
- **uPlot**：轻量但只覆盖单一折线/面积时间序列，无法覆盖堆叠柱、环图与散点，仍需引入第二套图表库导致双套主题与双套交互不一致。
- **全量手写 SVG**：坐标轴缩放、散点时间轴、多系列悬停命中检测与窄屏标签避让的自研与长期回归成本过高，不符合 0.5.0 快速交付且高可靠的目标。

## 5. 后续演进界限

- 0.5.0 锁定 `echarts@6.1.0` 与上述混合分工，不更换图表库。
- 后续版本若需进一步降低单页图表块体积，可在不改变 Spec 契约、严苛 CSP 与纯文本安全边界的前提下，按图种进一步细分懒加载块（如拆分 `donut` 与直角坐标系图）。
