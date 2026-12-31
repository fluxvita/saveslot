// The words of the browsing pages that explain a record and a table to someone who did not write
// them (docs/spec/13-web-viewer/05-browsing.md §1, §3): what went wrong, how a write came about, and
// what the evidence of a value says. A value the service adds later is shown as it is given.

/** The word for `key`, or the key itself when this version has none for it. */
const word = (words: Readonly<Record<string, string>>, key: string): string =>
  Object.hasOwn(words, key) ? (words[key] ?? key) : key;

export interface BrowseStrings {
  readonly errorNetwork: string;
  readonly errorBusy: (seconds: number | undefined) => string;
  readonly errorUnavailable: string;
  readonly errorNotFound: string;
  readonly errorScope: string;
  readonly errorQuery: string;
  /** A past moment that was not accepted, with what the service said of it. */
  readonly errorMoment: (said: string) => string;
  readonly errorExpired: string;
  readonly errorOther: string;
  /** The code beside the sentence, for whoever is asked for help. */
  readonly errorWithCode: (sentence: string, code: string) => string;

  readonly breadcrumb: string;
  readonly loadingRecords: string;
  readonly totalRecords: (n: number) => string;
  readonly pageOf: (page: number, pages: number) => string;
  readonly noRecordsTitle: string;
  readonly noRecordsDesc: string;
  readonly noMatchDesc: string;
  readonly editFilter: (text: string) => string;
  readonly dropFilter: (text: string) => string;
  readonly filterAdd: string;
  readonly filterSave: string;
  readonly columns: string;
  readonly columnsHidden: (n: number) => string;
  readonly columnsAll: string;
  readonly columnsHint: string;
  readonly columnWidth: string;
  readonly columnMove: string;
  readonly sortBy: string;
  readonly sortNone: string;
  readonly sortAsc: (label: string) => string;
  readonly sortDesc: (label: string) => string;
  readonly record: string;
  readonly tableArea: (table: string) => string;

  readonly externalData: string;
  readonly rowsWithoutExternal: (rows: string) => string;
  readonly tableId: string;
  readonly tableName: string;
  readonly tableTime: string;
  readonly tableZone: string;
  readonly tableVersion: string;

  /** What only a program or whoever is asked for help needs. */
  readonly technical: string;
  readonly slotId: string;
  readonly amount: string;
  readonly connectionId: string;
  readonly totalItems: (n: number) => string;
  /** Between the parts of a list in a sentence. */
  readonly comma: string;

  readonly recordId: string;
  readonly copyId: string;
  readonly copied: string;
  readonly prevRecord: string;
  readonly nextRecord: string;
  readonly recordPosition: (at: number, of: number) => string;
  /** The record open beside the list. */
  readonly openPage: string;
  readonly closeRecord: string;
  readonly emptyFields: (labels: readonly string[]) => string;
  readonly wholeText: string;
  readonly foldText: string;
  readonly aboutTable: string;
  readonly showEvidence: string;
  readonly hideEvidence: string;
  readonly showEmpty: (n: number) => string;
  readonly hideEmpty: string;
  readonly opensNewTab: string;
  readonly level: (level: string) => string;
  readonly literal: (literal: string) => string;
  readonly intent: (intent: string) => string;
  readonly result: (result: string) => string;
  readonly schemaChange: (code: string) => string;
  readonly deletionPlace: (place: string) => string;
  readonly deletionState: (state: string) => string;
  readonly pendingBy: (who: string) => string;
  readonly sourceKind: (kind: string) => string;
  /** Of the sources every field of a write has in common. */
  readonly writeSources: string;
  readonly moreFields: (n: number) => string;
}

export const BROWSE_ZH: BrowseStrings = {
  errorNetwork: "连不上服务，请检查网络后重试。",
  errorBusy: (n) => (n === undefined ? "请求太多，请稍后重试。" : `请求太多，请在 ${n} 秒后重试。`),
  errorUnavailable: "服务暂时不可用，请稍后重试。",
  errorNotFound: "没有找到要看的内容，它可能已被移除。",
  errorScope: "当前登录没有查看这项内容的权限。",
  errorQuery: "查询条件不被接受，请检查筛选的值。",
  errorMoment: (said) => `填写的时间不被接受，请检查后再试。服务的说明：${said}`,
  errorExpired: "内容在读取期间有变化，请刷新后重试。",
  errorOther: "读取失败，请重试。",
  errorWithCode: (sentence, code) => `${sentence}（${code}）`,

  breadcrumb: "当前位置",
  loadingRecords: "正在读取…",
  totalRecords: (n) => `共 ${n.toLocaleString("zh-CN")} 条`,
  pageOf: (page, pages) => `第 ${page} / ${pages} 页`,
  noRecordsTitle: "这张表还没有记录",
  noRecordsDesc: "Agent 写入数据后，会显示在这里。",
  noMatchDesc: "可以修改或清空上方的筛选条件。",
  editFilter: (text) => `修改筛选：${text}`,
  dropFilter: (text) => `去掉筛选：${text}`,
  filterAdd: "添加",
  filterSave: "保存",
  columns: "显示设置",
  columnsHidden: (n) => `已隐藏 ${n} 列`,
  columnsAll: "恢复默认",
  columnsHint: "拖动表头可以换位置，拖动列边可以调宽度。只在这台设备上生效。",
  columnWidth: "拖动调宽度，双击自动合适",
  columnMove: "点击排序，拖动换位置",
  sortBy: "排序",
  sortNone: "默认排序",
  sortAsc: (label) => `${label} ↑`,
  sortDesc: (label) => `${label} ↓`,
  record: "记录",
  tableArea: (table) => `${table}的记录`,

  externalData: "外部数据",
  rowsWithoutExternal: (rows) => `${rows}（不含外部数据）`,
  tableId: "表 ID",
  tableName: "查询用的表名",
  tableTime: "时间类型",
  tableZone: "时区",
  tableVersion: "结构版本",

  technical: "技术信息",
  slotId: "编号",
  amount: "数量",
  connectionId: "编号",
  totalItems: (n) => `共 ${n.toLocaleString("zh-CN")} 项`,
  comma: "、",

  recordId: "记录 ID",
  copyId: "复制",
  copied: "已复制",
  prevRecord: "上一条",
  nextRecord: "下一条",
  recordPosition: (at, of) => `本页第 ${at} / ${of} 条`,
  openPage: "打开整页，看修改记录和依据",
  closeRecord: "关闭",
  emptyFields: (labels) => `没有填写：${labels.join("、")}`,
  wholeText: "展开全文",
  foldText: "收起",
  aboutTable: "关于这张表",
  showEvidence: "看每一项的依据",
  hideEvidence: "收起依据",
  showEmpty: (n) => `显示 ${n} 个空字段`,
  hideEmpty: "收起空字段",
  opensNewTab: "在新标签页打开",
  level: (level) => word({ user_stated: "用户说的", agent_inferred: "由 Agent 推断" }, level),
  literal: (literal) =>
    word(
      {
        hit: "来源里有原话",
        miss: "来源里没有原话",
        na: "不比对原话",
      },
      literal,
    ),
  intent: (intent) =>
    word(
      {
        insert: "新增",
        update: "更新",
        correct: "更正",
        revoke: "撤销",
        deletion: "删除",
        deletion_cancelled: "取消删除",
        schema_switch: "结构变更",
        values_repair: "修复数值",
      },
      intent,
    ),
  result: (result) =>
    word(
      {
        applied: "已生效",
        candidate: "未生效，与现有值冲突",
        awaiting: "待确认",
        corroborated: "与现有值一致",
        superseded: "已被后来的写入取代",
        rejected: "已拒绝",
        dropped: "已移除",
      },
      result,
    ),
  schemaChange: (x) =>
    word(
      {
        create_slot: "新建数据",
        rename_slot: "改数据的名字",
        change_timezone: "改时区",
        add_table: "新增表格",
        add_derived_table: "新增汇总表",
        drop_table: "删除表格",
        rename_table: "表格改名",
        change_duplicate_keys: "改查重的依据",
        change_together: "改要一起变的字段",
        change_time_field: "改时间字段",
        add_external_key: "新增外部编号",
        drop_external_key: "去掉外部编号",
        change_link_target: "改连到哪里",
        change_time_type: "改时间类型",
        change_entity_key: "改区分的依据",
        change_granularity: "改时间记到多细",
        change_table_kind: "改表格类型",
        change_external_key: "改外部编号",
        add_optional_field: "新增字段",
        add_required_field: "新增必填字段",
        drop_field: "删除字段",
        rename_field: "字段改名",
        loosen_constraint: "放宽要求",
        tighten_constraint: "收紧要求",
        change_precision: "改小数位数",
        change_unit: "改单位",
        change_dimension: "改计量种类",
        change_type: "改字段类型",
        change_ref: "改指向的表格",
        change_rule: "改汇总的算法",
        change_description: "改说明",
        change_aliases: "改别名",
        change_labels: "改显示的名字",
      },
      x,
    ),
  deletionPlace: (x) => word({ store: "数据", backups: "备份", residue: "残留的副本" }, x),
  deletionState: (x) =>
    word(
      {
        logically_deleted: "已看不到，等待永久清除",
        physically_deleted: "已永久清除",
        retained: "还留着",
        expired: "已过期清除",
      },
      x,
    ),
  pendingBy: (who) => `${who} 提出`,
  sourceKind: (kind) =>
    word(
      {
        user_message: "用户消息",
        agent_note: "Agent 笔记",
        tool_result: "工具结果",
        file_ref: "文件",
        api_call: "接口调用",
        page_action: "页面操作",
      },
      kind,
    ),
  writeSources: "这次写入的来源",
  moreFields: (n) => `显示其余 ${n} 个字段`,
};

export const BROWSE_EN: BrowseStrings = {
  errorNetwork: "The service cannot be reached. Check the network and try again.",
  errorBusy: (n) =>
    n === undefined
      ? "Too many requests. Try again shortly."
      : `Too many requests. Try again in ${n} s.`,
  errorUnavailable: "The service is unavailable for now. Try again shortly.",
  errorNotFound: "This was not found; it may have been removed.",
  errorScope: "This sign-in may not see this.",
  errorQuery: "The query was not accepted. Check the values of the filters.",
  errorMoment: (said) =>
    `This moment was not accepted. Check what you typed. The service says: ${said}`,
  errorExpired: "The data changed while it was read. Refresh and try again.",
  errorOther: "This could not be read. Try again.",
  errorWithCode: (sentence, code) => `${sentence} (${code})`,

  breadcrumb: "Breadcrumb",
  loadingRecords: "Loading…",
  totalRecords: (n) => (n === 1 ? "1 record" : `${n.toLocaleString("en-US")} records`),
  pageOf: (page, pages) => `Page ${page} of ${pages}`,
  noRecordsTitle: "This table has no records yet",
  noRecordsDesc: "What an agent writes appears here.",
  noMatchDesc: "Change or clear the filters above.",
  editFilter: (text) => `Change the filter: ${text}`,
  dropFilter: (text) => `Remove the filter: ${text}`,
  filterAdd: "Add",
  filterSave: "Save",
  columns: "Display",
  columnsHidden: (n) => `${n} hidden`,
  columnsAll: "Reset",
  columnsHint:
    "Drag a heading to move its column, or its edge to set the width. Kept on this device.",
  columnWidth: "Drag to set the width, double-click to fit",
  columnMove: "Click to sort, drag to move",
  sortBy: "Sort",
  sortNone: "Default order",
  sortAsc: (label) => `${label} ↑`,
  sortDesc: (label) => `${label} ↓`,
  record: "Record",
  tableArea: (table) => `Records of ${table}`,

  externalData: "External data",
  rowsWithoutExternal: (rows) => `${rows}, external data not counted`,
  tableId: "Table ID",
  tableName: "Name in queries",
  tableTime: "Kind of time",
  tableZone: "Time zone",
  tableVersion: "Schema version",

  technical: "Technical details",
  slotId: "Slot ID",
  amount: "Size",
  connectionId: "ID",
  totalItems: (n) => (n === 1 ? "1 item" : `${n.toLocaleString("en-US")} items`),
  comma: "; ",

  recordId: "Record ID",
  copyId: "Copy",
  copied: "Copied",
  prevRecord: "Previous",
  nextRecord: "Next",
  recordPosition: (at, of) => `${at} of ${of} on this page`,
  openPage: "Open the page, with history and sources",
  closeRecord: "Close",
  emptyFields: (labels) => `Not filled in: ${labels.join(", ")}`,
  wholeText: "Show all",
  foldText: "Show less",
  aboutTable: "About this table",
  showEvidence: "Show evidence",
  hideEvidence: "Hide evidence",
  showEmpty: (n) => (n === 1 ? "Show 1 empty field" : `Show ${n} empty fields`),
  hideEmpty: "Hide empty fields",
  opensNewTab: "Opens in a new tab",
  level: (level) =>
    word({ user_stated: "Stated by the user", agent_inferred: "Inferred by an agent" }, level),
  literal: (literal) =>
    word(
      {
        hit: "Same words in the source",
        miss: "Not word for word in the source",
        na: "Not compared with the source",
      },
      literal,
    ),
  intent: (intent) =>
    word(
      {
        insert: "Added",
        update: "Updated",
        correct: "Corrected",
        revoke: "Revoked",
        deletion: "Deletion",
        deletion_cancelled: "Deletion cancelled",
        schema_switch: "Schema change",
        values_repair: "Values repaired",
      },
      intent,
    ),
  result: (result) =>
    word(
      {
        applied: "In effect",
        candidate: "Not in effect: conflicts with the value there",
        awaiting: "Awaiting confirmation",
        corroborated: "Same as the value there",
        superseded: "Replaced by a later write",
        rejected: "Rejected",
        dropped: "Dropped",
      },
      result,
    ),
  schemaChange: (x) => x.replaceAll("_", " "),
  deletionPlace: (x) =>
    word({ store: "Data", backups: "Backups", residue: "Copies left behind" }, x),
  deletionState: (x) =>
    word(
      {
        logically_deleted: "Hidden, awaiting permanent removal",
        physically_deleted: "Permanently removed",
        retained: "Still kept",
        expired: "Expired and removed",
      },
      x,
    ),
  pendingBy: (who) => `Asked for by ${who}`,
  sourceKind: (kind) =>
    word(
      {
        user_message: "User message",
        agent_note: "Agent note",
        tool_result: "Tool result",
        file_ref: "File",
        api_call: "API call",
        page_action: "Page action",
      },
      kind,
    ),
  writeSources: "Sources of this write",
  moreFields: (n) => (n === 1 ? "Show 1 more field" : `Show ${n} more fields`),
};
