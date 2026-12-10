import { choice, happenedAt, type TemplateDef, text } from "../define.ts";

export const PROJECT_KEEPER: TemplateDef = {
  id: "project-keeper",
  tables: [
    {
      name: "decisions",
      label: ["Decisions", "决定"],
      about: ["One row per decision and why it was made.", "每个决定一行，带理由。"],
      time: { type: "none" },
      fields: [
        text("project", "Project", "项目"),
        text("decision", "Decision", "决定", { required: true }),
        text("why", "Why", "理由"),
        choice("status", "Status", "状态", ["proposed", "decided", "superseded"]),
      ],
    },
    {
      name: "run_events",
      label: ["Run events", "运行事件"],
      about: ["One row per thing that happened while working.", "工作过程中发生的每件事一行。"],
      time: { type: "event", field: "at" },
      fields: [
        happenedAt("at", "When", "时间"),
        text("event", "Event", "事件", { required: true }),
        text("host", "Host", "宿主"),
      ],
    },
    {
      name: "tasks",
      label: ["Tasks", "任务"],
      about: ["One row per task.", "每个任务一行。"],
      time: { type: "none" },
      fields: [
        text("project", "Project", "项目"),
        text("task", "Task", "任务", { required: true }),
        text("owner", "Owner", "谁在做"),
        choice("state", "State", "状态", ["todo", "doing", "blocked", "done"]),
      ],
    },
    {
      name: "handoffs",
      label: ["Handoffs", "交接记录"],
      about: ["One row per handoff between agents or people.", "每次交接一行。"],
      time: { type: "event", field: "at" },
      fields: [
        happenedAt("at", "When", "时间"),
        text("project", "Project", "项目"),
        text("handoff", "Handoff", "交接", { required: true }),
        text("handed_by", "From", "来自"),
      ],
    },
  ],
};
