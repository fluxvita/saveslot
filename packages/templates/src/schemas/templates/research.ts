import { choice, date, happenedOn, ref, type TemplateDef, text } from "../define.ts";

const LEVEL = ["high", "medium", "low"] as const;
const VERIFICATION = ["unverified", "single_source", "confirmed", "disputed"] as const;
const INSIGHT_STATUS = ["draft", "holding", "revised", "retired"] as const;

export const RESEARCH_HUB: TemplateDef = {
  id: "research-hub",
  tables: [
    {
      name: "research_topics",
      label: ["Research topics", "研究主题"],
      about: ["One row per question you are researching.", "你在研究的每个问题一行。"],
      time: { type: "none" },
      fields: [
        text("topic", "Topic", "主题名称", { required: true }),
        text("research_question", "Research question", "研究问题"),
        text("scope", "Scope", "研究范围"),
        text("tags", "Tags", "分类标签"),
        choice("priority", "Priority", "优先级", LEVEL),
        choice("status", "Status", "状态", ["active", "paused", "done"]),
        date("started", "Started", "开始日期"),
        date("last_researched", "Last researched", "最近研究"),
        date("review_on", "Review on", "下次复查"),
      ],
    },
    {
      name: "sources",
      label: ["Sources", "研究资料"],
      about: [
        "One row per article, report or file you collected.",
        "收录的每份文章、报告或文件一行。",
      ],
      time: { type: "none" },
      fields: [
        text("title", "Title", "资料标题", { required: true }),
        text("link", "Link or file", "原始链接/附件"),
        text("publisher", "Publisher", "来源名称"),
        text("source_type", "Source type", "来源类型"),
        ref("topic", "Topic", "关联主题", "research_topics"),
        date("published", "Published", "发布日期"),
        date("added", "Added", "收录日期"),
        text("what_it_says", "What it says", "内容摘要"),
        text("key_data", "Key data", "关键数据"),
        choice("credibility", "Credibility", "可信程度", [...LEVEL, "unknown"]),
        choice("reading", "Reading", "阅读状态", ["unread", "skimmed", "read"]),
      ],
    },
    {
      name: "findings",
      label: ["Findings", "研究发现与结论"],
      about: [
        "One row per conclusion, with the evidence for and against it.",
        "每条结论一行，带支持和反面的证据。",
      ],
      time: { type: "none" },
      fields: [
        text("finding", "Finding", "结论", { required: true }),
        ref("topic", "Topic", "关联主题", "research_topics"),
        text("type", "Type", "类型"),
        text("supporting_evidence", "Supporting evidence", "支持证据"),
        text("counter_evidence", "Counter-evidence", "反面证据"),
        choice("confidence", "Confidence", "可信程度", LEVEL),
        text("why_it_matters", "Why it matters", "对决策的影响"),
        text("still_to_verify", "Still to verify", "待验证问题"),
        choice("status", "Status", "状态", ["draft", "supported", "disputed", "retired"]),
        date("last_updated", "Last updated", "最后更新"),
      ],
    },
  ],
};

export const INDUSTRY_TRACKER: TemplateDef = {
  id: "industry-tracker",
  tables: [
    {
      name: "watchlist",
      label: ["Watchlist", "关注清单"],
      about: ["One row per company, topic or source you are watching.", "你在关注的每个对象一行。"],
      time: { type: "none" },
      fields: [
        text("watching", "Watching", "关注对象", { required: true }),
        text("type", "Type", "对象类型"),
        text("why_it_matters", "Why it matters", "关注原因"),
        text("keywords", "Keywords", "关键词"),
        text("where_to_look", "Where to look", "重点信息源"),
        choice("priority", "Priority", "优先级", LEVEL),
        text("check_every", "Check every", "检查频率"),
        date("last_check", "Last check", "最近检查"),
        text("last_check_result", "Last check result", "检查结果"),
        date("next_check", "Next check", "下次检查"),
      ],
    },
    {
      name: "signals",
      label: ["Signals", "行业事件与变化"],
      about: [
        "One row per event or change, on the day you found it; the day it happened may be unknown.",
        "每个事件或变化一行，记在发现那天；发生日期可以不知道。",
      ],
      time: { type: "event", field: "found" },
      fields: [
        happenedOn("found", "Found", "发现日期"),
        text("signal", "Signal", "事件", { required: true }),
        ref("watching", "Watching", "关联关注对象", "watchlist"),
        text("type", "Type", "事件类型"),
        date("happened", "Happened", "事件日期"),
        text("what_happened", "What happened", "事实描述"),
        text("before", "Before", "变化前"),
        text("after", "After", "变化后"),
        text("sources", "Sources", "来源链接"),
        choice("importance", "Importance", "重要性", LEVEL),
        choice("verification", "Verification", "核实状态", VERIFICATION),
        choice("handling", "Handling", "处理状态", ["new", "reviewed", "acted", "ignored"]),
      ],
    },
    {
      name: "insights",
      label: ["Insights", "行业洞察"],
      about: ["One row per judgment drawn from the signals.", "从事件里得出的每条判断一行。"],
      time: { type: "none" },
      fields: [
        text("judgment", "Judgment", "洞察/判断", { required: true }),
        text("area", "Area", "关联行业"),
        text("supporting_signals", "Supporting signals", "支持事件"),
        text("counter_evidence", "Counter-evidence", "反面证据"),
        text("impact", "Impact on you", "潜在影响"),
        choice("importance", "Importance", "重要性", LEVEL),
        choice("confidence", "Confidence", "可信程度", LEVEL),
        text("suggested_action", "Suggested action", "建议行动"),
        choice("status", "Status", "状态", INSIGHT_STATUS),
        date("last_assessed", "Last assessed", "最后评估"),
      ],
    },
  ],
};

export const COMPETITOR_TRACKER: TemplateDef = {
  id: "competitor-tracker",
  tables: [
    {
      name: "competitors",
      label: ["Competitors", "竞品档案"],
      about: ["One row per competitor.", "每个竞品一行。"],
      time: { type: "none" },
      fields: [
        text("competitor", "Competitor", "竞品名称", { required: true }),
        text("website", "Website", "官网"),
        text("category", "Category", "产品类别"),
        text("for_whom", "For whom", "目标用户"),
        text("core_value", "Core value", "核心价值"),
        text("main_features", "Main features", "主要功能"),
        text("pricing", "Pricing", "定价模式"),
        text("how_it_competes", "How it competes", "竞争关系"),
        text("strengths", "Strengths", "主要优势"),
        text("weaknesses", "Weaknesses", "主要弱点"),
        date("last_verified", "Last verified", "最近核实"),
      ],
    },
    {
      name: "competitor_changes",
      label: ["Competitor changes", "竞品变化记录"],
      about: [
        "One row per change, on the day you found it; the day it happened may be unknown.",
        "每次变化一行，记在发现那天；发生日期可以不知道。",
      ],
      time: { type: "event", field: "found" },
      fields: [
        happenedOn("found", "Found", "发现日期"),
        ref("competitor", "Competitor", "竞品", "competitors"),
        text("type", "Type", "变化类型"),
        text("what_changed", "What changed", "变化内容", { required: true }),
        text("before", "Before", "变化前"),
        text("after", "After", "变化后"),
        date("happened", "Happened", "事件日期"),
        text("evidence", "Evidence", "证据链接"),
        choice("importance", "Importance", "重要性", LEVEL),
        choice("verification", "Verification", "核实状态", VERIFICATION),
      ],
    },
    {
      name: "competitive_insights",
      label: ["Competitive insights", "竞品分析"],
      about: ["One row per question you analysed.", "每个分析主题一行。"],
      time: { type: "none" },
      fields: [
        text("question", "Question", "分析主题", { required: true }),
        text("competitors", "Competitors", "关联竞品"),
        text("what_we_found", "What we found", "关键发现"),
        text("evidence", "Evidence", "支持证据"),
        choice("confidence", "Confidence", "可信程度", LEVEL),
        text("impact", "Impact on us", "竞争影响"),
        text("suggested_response", "Suggested response", "应对建议"),
        choice("status", "Status", "状态", INSIGHT_STATUS),
        date("last_updated", "Last updated", "最后更新"),
      ],
    },
  ],
};
