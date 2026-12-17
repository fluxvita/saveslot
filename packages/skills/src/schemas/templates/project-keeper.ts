import { choice, happenedAt, ref, type TemplateDef, text } from "../define.ts";

export const PROJECT_KEEPER: TemplateDef = {
  id: "project-keeper",
  tables: [
    {
      name: "decisions",
      label: ["Decisions", "决定"],
      about: [
        "One row per architecture decision or temporary hack, with area, rationale and supersedes link.",
        "每个架构决定或临时方案一行，带模块范围、理由和替代关联。",
      ],
      time: { type: "none" },
      fields: [
        text("project", "Project", "项目"),
        text("area", "Area", "模块范围", { note: ["e.g. auth", "如 auth"] }),
        text("decision", "Decision", "决定", { required: true }),
        text("why", "Why", "理由"),
        choice("status", "Status", "状态", ["proposed", "decided", "superseded", "deprecated"]),
        choice("scope", "Scope", "适用范围", ["project", "session"]),
        ref("replaces", "Replaces", "替代决定", "decisions"),
      ],
    },
    {
      name: "run_events",
      label: ["Run events", "运行事件"],
      about: [
        "One row per deploy, migration, release, incident or environment milestone.",
        "每次部署、迁移、发版、故障或环境变更一行。",
      ],
      time: { type: "event", field: "at" },
      fields: [
        happenedAt("at", "When", "时间"),
        text("project", "Project", "项目"),
        choice("kind", "Kind", "类型", [
          "deploy",
          "migration",
          "release",
          "incident",
          "env_change",
          "ci_run",
          "other",
        ]),
        text("event", "Event", "事件", { required: true }),
        choice("outcome", "Outcome", "结果", ["ok", "failed", "rolled_back", "partial"]),
        text("host", "Host", "宿主"),
        text("branch_or_pr", "Branch or PR", "分支或 PR"),
      ],
    },
    {
      name: "tasks",
      label: ["Tasks", "任务"],
      about: [
        "One row per engineering task with module area, priority, blocker and branch anchor.",
        "每个工程任务一行，带模块范围、优先级、阻塞原因和分支关联。",
      ],
      time: { type: "none" },
      fields: [
        text("project", "Project", "项目"),
        text("area", "Area", "模块范围", { note: ["e.g. auth", "如 auth"] }),
        text("task", "Task", "任务", { required: true }),
        text("owner", "Owner", "谁在做"),
        choice("state", "State", "状态", [
          "todo",
          "doing",
          "blocked",
          "done",
          "needs_review",
          "cancelled",
        ]),
        choice("priority", "Priority", "优先级", ["urgent", "high", "normal", "low"]),
        text("blocked_by", "Blocked by", "阻塞原因"),
        text("branch_or_pr", "Branch or PR", "分支或 PR"),
      ],
    },
    {
      name: "handoffs",
      label: ["Handoffs", "交接记录"],
      about: [
        "One row per session handoff between coding agents or people, with branch, next step and gotchas.",
        "每次协作或会话交接一行，带分支、下一步、踩坑提示和验证状态。",
      ],
      time: { type: "event", field: "at" },
      fields: [
        happenedAt("at", "When", "时间"),
        text("project", "Project", "项目"),
        text("area", "Area", "模块范围", { note: ["e.g. auth", "如 auth"] }),
        text("handoff", "Handoff", "交接", { required: true }),
        text("next_step", "Next step", "下一步"),
        text("gotchas", "Gotchas", "踩坑与注意"),
        text("branch_or_pr", "Branch or PR", "分支或 PR"),
        choice("verification_status", "Checks", "验证状态", [
          "passing",
          "failing",
          "partial",
          "not_run",
        ]),
        text("handed_by", "From", "来自"),
      ],
    },
  ],
};
