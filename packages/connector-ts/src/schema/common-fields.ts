// Fields many sources share, ready to put in a table, each with its names in people's languages, so
// connector authors do not translate them again. Use one as it is, or with changes:
// `{ ...commonFields.startAt, required: true }`.

import type { FieldDefinition } from "./definition.ts";

export const commonFields = {
  /** When the record started: a sleep, a workout, a reading's moment. */
  startAt: {
    name: "start_at",
    type: "zoned_datetime",
    description: "When it started",
    labels: { en: "Start", "zh-CN": "开始时间", "zh-TW": "開始時間" },
  },
  /** When the record ended. */
  endAt: {
    name: "end_at",
    type: "zoned_datetime",
    description: "When it ended",
    labels: { en: "End", "zh-CN": "结束时间", "zh-TW": "結束時間" },
  },
  /** The app that wrote the record into the source, e.g. a phone's health store. */
  sourceApp: {
    name: "source_app",
    type: "text",
    description: "The app that wrote it",
    labels: { en: "App", "zh-CN": "来源应用", "zh-TW": "來源應用程式" },
  },
  /** The device the record was measured or made on. */
  device: {
    name: "device",
    type: "text",
    description: "The device it came from",
    labels: { en: "Device", "zh-CN": "设备", "zh-TW": "裝置" },
  },
} as const satisfies Record<string, FieldDefinition>;
