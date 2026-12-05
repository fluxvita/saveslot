// The step from format 5 to 6 keeps its own copies of what it builds and reads the log's tables
// with (log-tables.ts; docs/zh-CN/process/decisions/log-tables-in-an-upgrade.md §2.2). In the
// version that wrote the step they are what the normal path has: its DDL is the one a new store of
// format 6 is made with, and its filtered reader is the kernel's lowest block reader. A later
// version that changes either changes the normal path's, not the step's copy, and this check with
// it (comparing then with format 6's as it was).

import { describe, expect, it } from "vitest";
import { KERNEL_TABLES } from "../store/format-v1.ts";
import { READABLE_CONTENT } from "../store/readable-content.ts";
import { FILTERED_LOG_CONTENT, LOG_TABLES_DDL } from "./log-tables.ts";

const ddlOf = (name: string) => KERNEL_TABLES.find((t) => t.name === name)?.ddl;

describe("the step to format 6's own copies", () => {
  it("make the log's tables as a new store of format 6 has them", () => {
    expect(ddlOf("log_events")).toBe(`${LOG_TABLES_DDL.log_events.join(";\n")};`);
    expect(ddlOf("log_content")).toBe(`${LOG_TABLES_DDL.log_content.join(";\n")};`);
    expect(ddlOf("events")).toBeUndefined();
    expect(ddlOf("content")).toBeUndefined();
  });

  it("read through pending_blocks as the kernel's lowest block reader does", () => {
    expect(FILTERED_LOG_CONTENT).toBe(READABLE_CONTENT);
  });
});
