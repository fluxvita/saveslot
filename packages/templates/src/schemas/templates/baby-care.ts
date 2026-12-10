import {
  choice,
  date,
  datetime,
  happenedAt,
  happenedOn,
  integer,
  quantity,
  type TemplateDef,
  text,
} from "../define.ts";

const notes = text("notes", "Notes", "备注");

export const BABY_CARE: TemplateDef = {
  id: "baby-care",
  tables: [
    {
      name: "baby_profile",
      label: ["Baby profile", "宝宝档案"],
      about: [
        "One row per baby. Age is worked out from the birth date, not stored.",
        "每个宝宝一行。月龄由出生日期算出，不另存。",
      ],
      time: { type: "none" },
      fields: [
        text("name", "Name", "姓名", { required: true }),
        date("born", "Born", "出生日期"),
        text("caregivers", "Caregivers", "照护者"),
        notes,
      ],
    },
    {
      name: "daily_care",
      label: ["Daily care", "生活记录"],
      about: [
        "One row per sleep, feed, diaper or other moment of care.",
        "每次睡觉、喂奶、换尿布等一行。",
      ],
      time: { type: "event", field: "started_at" },
      fields: [
        happenedAt("started_at", "Started", "开始时间"),
        datetime("ended_at", "Ended", "结束时间"),
        choice("activity", "Activity", "活动", [
          "sleep",
          "bottle",
          "nursing",
          "wet_diaper",
          "dirty_diaper",
          "solids",
          "play",
          "other",
        ]),
        quantity("duration", "Duration", "时长", "min"),
        quantity("bottle_milk", "Bottle milk", "瓶喂奶量", "mL"),
        text("details", "Details", "详情"),
        text("caregiver", "Caregiver", "照护者"),
      ],
    },
    {
      name: "growth_measurements",
      label: ["Growth measurements", "成长测量"],
      about: [
        "One row per measurement day. Current weight is the row with the latest date that has a weight.",
        "每次测量一行。当前体重是 date 最晚、weight 有值的那一行。",
      ],
      time: { type: "event", field: "date" },
      fields: [
        happenedOn("date", "Date", "日期"),
        quantity("weight", "Weight", "体重", "kg", { scale: 3 }),
        quantity("length", "Length", "身长", "cm"),
        quantity("head", "Head", "头围", "cm"),
        text("measured_by", "Measured by", "测量来源"),
      ],
    },
    {
      name: "medical_records",
      label: ["Medical records", "病历档案"],
      about: ["One row per visit, as the record says.", "每次就诊一行，照病历记。"],
      time: { type: "event", field: "date" },
      fields: [
        happenedOn("date", "Date", "日期"),
        text("visit", "Visit", "就诊类型"),
        text("reason", "Reason", "就诊原因"),
        text("findings", "Recorded findings", "病历记录"),
        text("source_document", "Source document", "原始资料"),
      ],
    },
    {
      name: "vaccinations",
      label: ["Vaccinations", "疫苗记录"],
      about: [
        "One row per dose, on the day it was given or is due.",
        "每一剂一行，记接种或应接种的那天。",
      ],
      time: { type: "event", field: "date" },
      fields: [
        happenedOn("date", "Date", "日期"),
        text("vaccine", "Vaccine", "疫苗", { required: true }),
        text("dose", "Dose", "剂次"),
        choice("status", "Status", "状态", ["due", "given", "postponed", "skipped"]),
        text("source_document", "Source document", "凭证"),
        notes,
      ],
    },
    {
      name: "recipes",
      label: ["Recipes", "辅食食谱"],
      about: ["One row per recipe.", "每个食谱一行。"],
      time: { type: "none" },
      fields: [
        text("recipe", "Recipe", "食谱", { required: true }),
        text("ingredients", "Ingredients", "食材"),
        text("texture", "Texture", "质地"),
        text("preparation", "Preparation", "制作记录"),
        choice("status", "Status", "状态", ["to_try", "tried", "regular", "dropped"]),
        notes,
      ],
    },
    {
      name: "first_foods",
      label: ["First foods", "辅食尝试"],
      about: ["One row per food the baby has tried.", "宝宝尝试过的每种食物一行。"],
      time: { type: "none" },
      fields: [
        text("food", "Food", "食物", { required: true }),
        text("food_group", "Group", "分类"),
        date("first_tried", "First tried", "首次尝试"),
        integer("times", "Times", "尝试次数", { min: 0 }),
        text("reaction", "Observed reaction", "观察反应"),
        choice("preference", "Preference", "喜好", ["liked", "neutral", "disliked", "unknown"]),
        notes,
      ],
    },
  ],
};
