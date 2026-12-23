import { describe, expect, it } from "vitest";
import {
  INITIAL_RECORDS_PAGE,
  recordsPageNext,
  recordsPagePrev,
  recordsPageReset,
  shouldRestartOnHandleExpired,
} from "./records-paging.ts";

describe("records pagination and handle_expired transitions", () => {
  it("walks forward/back and resets cursor + stack cleanly on manual refresh", () => {
    const page2 = recordsPageNext(INITIAL_RECORDS_PAGE, "cur_20");
    expect(page2).toEqual({ cursor: "cur_20", stack: [undefined], nonce: 0, expiredReset: false });

    const page3 = recordsPageNext(page2, "cur_40");
    expect(page3).toEqual({
      cursor: "cur_40",
      stack: [undefined, "cur_20"],
      nonce: 0,
      expiredReset: false,
    });

    const backToPage2 = recordsPagePrev(page3);
    expect(backToPage2).toEqual({
      cursor: "cur_20",
      stack: [undefined],
      nonce: 0,
      expiredReset: false,
    });

    // Manual refresh from page 2+ clears cursor and stack to read a fresh page-1 snapshot.
    const refreshed = recordsPageReset(page3, false);
    expect(refreshed).toEqual({
      cursor: undefined,
      stack: [],
      nonce: 1,
      expiredReset: false,
    });
  });

  it("restarts from page 1 with expiredReset flag on handle_expired only for later pages", () => {
    expect(shouldRestartOnHandleExpired(undefined, "handle_expired")).toBe(false);
    expect(shouldRestartOnHandleExpired("cur_20", "invalid_argument")).toBe(false);
    expect(shouldRestartOnHandleExpired("cur_20", "handle_expired")).toBe(true);

    const page2 = recordsPageNext(INITIAL_RECORDS_PAGE, "cur_20");
    const restarted = recordsPageReset(page2, true);
    expect(restarted).toEqual({
      cursor: undefined,
      stack: [],
      nonce: 1,
      expiredReset: true,
    });

    // Next user navigation clears the expired notice.
    const nextAfterRestart = recordsPageNext(restarted, "cur_fresh_20");
    expect(nextAfterRestart.expiredReset).toBe(false);
  });
});
