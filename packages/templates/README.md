# 官方模板（`@saveslot-cloud/templates`）

官方 Slot 模板的唯一来源：每个模板是一个标准 Agent Skill 包，放在 `skills/<模板 ID>/`。console、api、admin 都从这个包取模板内容，不再各存一份。方案见 cloud#11（note 21641、21645）。

## 目录

```
packages/templates/
├── skills/<id>/              模板内容，目录名就是模板 ID
├── src/format/               Skill 包格式和校验
├── src/schemas/              内置模板的官方表结构（原 packages/template-schemas），规则见 docs/08；console 从 `@saveslot-cloud/templates/schemas` 引（不带 Node 依赖）
├── src/catalog.ts            静态清单里每个模板的条目（名称、简介、分类、地区、地址）；console 从 `@saveslot-cloud/templates/catalog` 引它的类型（不带 Node 依赖）
├── src/build-static.ts       生成 console 的静态文件
├── src/*.test.ts             每个包跑校验；表结构参考用内核编译（测试放在 src 下，跟仓库的 vitest 配置一致）
└── scripts/build-static.ts   命令行入口
```

## Skill 包格式

```
<id>/
├── SKILL.md                    必需
├── references/table-schemas/   表结构参考，每个文件一张表的内核定义
├── recommended-sources.json    可选
└── console.json                必需（官方模板）
```

- **`SKILL.md`**：YAML front matter 必须有 `name` 和 `description`，可选 `license`、`compatibility`、`metadata`、`allowed-tools`，其他键不收。
  - `name` 只用小写字母、数字和单个连字符，至多 64 字符，就是模板 ID，要和目录名一致。
  - `description` 写给 Agent 看，至多 1024 字符。
  - 正文写适用场景、对话步骤和记录规则。
- **`references/`**：Agent 按需读的参考。`table-schemas/*.json` 只是参考，不会自动建表；`memory.json` 的说明里写 `<Skill URL>`，由 Agent 换成它读 Skill 的地址。
- **`recommended-sources.json`**：`[{"id", "name"}]`，按推荐顺序。
- **`console.json`**：工作台显示的内容。
  - `name`、`summary`（中英文）和 `category` 必须有，`tags` 取模板库的分类 ID。
  - `opener` 是开场白，中英文各一份，`{skill_url}` 代表 Skill 地址。
  - `scenarios`（适用场景）、`examples`（记录示例）每项中英文各一份。
- **其他限制**：
  - 只收文本文件。至多 100 个文件，单个 256 KiB，合计 1 MiB。
  - Markdown 里的相对链接和反引号路径都要指向包里的文件，不能用 `..` 越出包根。
  - 链接文字至多 200、目标至多 400 字符，不含方括号和圆括号。
  - 含链接的行至多 4000 字符。

## 加或改一个模板

只改 `skills/<id>/`，走 MR。合并前 `pnpm check` 里跑本包的测试：
- 每个包都要通过格式校验，能列进清单（有名称、简介、分类）。
- 每个内置模板都有包。
- 表结构参考用内核（`@fluxvita/saveslot-kernel`）按新建 Slot 的草稿编译一遍。一个模板的基础表一起编译，同名的不同设计轮流替换；派生表的规则要内核的受限 SQL，已发布的内核 0.1.0 没有导出加载它的函数，所以派生表只校验格式。

数据源 ID 是否在目录里、是否上架，由后台的数据源目录决定，这里不校验；工作台只显示它提供的数据源。

## 静态文件

`pnpm --dir packages/templates build:static <目录>` 把静态文件写进 console 在根路径提供的目录。包有错误就什么都不写。产物不提交。写出的内容：
- `skills/<id>/…`：每个 Skill 的全部文件，Agent 从 `/skills/<id>/SKILL.md` 读。
- `skills/index.json`：清单。每个模板一项：`id`、名称、简介、分类、标签、`description`、`path`、`regions`、推荐数据源。儿童类模板（`CHILD_TEMPLATE_IDS`）的 `regions` 只有 `global`，console 和插件按账号地区过滤。
- `template-refs/health/`、`template-refs/baby-care/`：按旧地址建的 Slot 会读这里，内容和对应 Skill 相同（`SKILL.md` 写成 `template.md`）。

## 还没接上的

console 只从本包读模板：构建时用 `pnpm skills` 生成静态文件，模板库、模板页、新手引导、新建 Slot 弹窗和建 Slot 都读它们，见 `docs/06-slot-templates.md`。
