// Unit tests for pending-item helpers, grace-period countdowns, error extractors,
// `user_session_only` guards, and RequestGate stale-response / 403-vs-404 protection (#639).

import type {
  DeletionDetail,
  PendingDetailResult,
  PendingListItem,
} from "@fluxvita/saveslot-contract";
import { describe, expect, it } from "vitest";
import { WebClient, WebError } from "./client.ts";
import {
  MOCK_PENDING_1_ID,
  MOCK_PENDING_2_ID,
  MOCK_PENDING_3_ID,
  MOCK_PENDING_4_ID,
  MOCK_PENDING_7_ID,
  MOCK_PENDING_8_ID,
  MOCK_PENDING_DETAILS,
  MOCK_PENDING_ITEMS,
  MOCK_SOURCE_RECEIPT_ID,
} from "./mock/browsing-fixtures.ts";
import {
  buildLocalResolveCommand,
  computeGraceCountdown,
  extractConfirmationMismatchCurrent,
  extractHandleExpiredDeletion,
  extractItemClosedInfo,
  extractPreviewOutdated,
  formatGraceCountdown,
  isSafeConfirmUrl,
  mergePendingListItems,
  runPendingDetailLoad,
  runPendingListLoad,
  runPrivacyDeletionPreviewLoad,
  viewerSubmittableDecisions,
} from "./pending-helpers.ts";
import { RequestGate } from "./request-gate.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function mustDetail(id: string): PendingDetailResult {
  const found = MOCK_PENDING_DETAILS[id];
  if (found === undefined) throw new Error(`missing mock pending detail ${id}`);
  return found;
}

function mustListItem(index: number): PendingListItem {
  const found = MOCK_PENDING_ITEMS[index];
  if (found === undefined) throw new Error(`missing mock pending item ${index}`);
  return found;
}

describe("grace-period countdown & local CLI command helpers", () => {
  it("computes remaining duration accurately and transitions to expired at and past the deadline", () => {
    const deadline = "2026-12-28T08:00:00.000Z";
    const deadlineMs = Date.parse(deadline);

    const multiDay = computeGraceCountdown(
      deadline,
      deadlineMs - (2 * 86_400 + 3 * 3_600 + 4 * 60 + 5) * 1_000,
    );
    expect(multiDay).toMatchObject({
      valid: true,
      expired: false,
      days: 2,
      hours: 3,
      minutes: 4,
      seconds: 5,
    });
    expect(formatGraceCountdown(multiDay, "en")).toBe("2d 3h 04m 05s");
    expect(formatGraceCountdown(multiDay, "zh-CN")).toBe("2天 3小时 04分 05秒");

    const subMinute = computeGraceCountdown(deadline, deadlineMs - 14_200);
    expect(subMinute).toMatchObject({ valid: true, expired: false, minutes: 0, seconds: 15 });
    expect(formatGraceCountdown(subMinute, "en")).toBe("15s");
    expect(formatGraceCountdown(subMinute, "zh-CN")).toBe("15秒");

    const exactZero = computeGraceCountdown(deadline, deadlineMs);
    expect(exactZero).toMatchObject({ valid: true, expired: true, remainingMs: 0 });
    expect(formatGraceCountdown(exactZero, "en")).toBe("Grace period ended");
    expect(formatGraceCountdown(exactZero, "zh-CN")).toBe("宽限期已过");

    const past = computeGraceCountdown(deadline, deadlineMs + 60_000);
    expect(past.expired).toBe(true);

    expect(computeGraceCountdown("not-a-timestamp").valid).toBe(false);
    expect(formatGraceCountdown(computeGraceCountdown(undefined), "en")).toBe("—");
  });

  it("builds exact local CLI commands for user_session_only decisions", () => {
    expect(buildLocalResolveCommand("pi_1111111111111111", "confirm")).toBe(
      "saveslot pending resolve pi_1111111111111111 confirm",
    );
    expect(buildLocalResolveCommand("pi_1111111111111111", "take_candidate", 2)).toBe(
      "saveslot pending resolve pi_1111111111111111 take_candidate --candidate 2",
    );
    expect(buildLocalResolveCommand("pi_1111111111111111", "take_previous")).toBe(
      "saveslot pending resolve pi_1111111111111111 take_previous",
    );
  });

  it("accepts only safe http(s) or same-origin relative confirm_url values", () => {
    expect(isSafeConfirmUrl("https://service.saveslot.example/oauth/confirm/tok_1")).toBe(true);
    expect(isSafeConfirmUrl("http://127.0.0.1:43123/oauth/confirm/tok_1")).toBe(true);
    expect(isSafeConfirmUrl("/oauth/confirm/tok_1")).toBe(true);
    expect(isSafeConfirmUrl("//evil.example/oauth/confirm/tok_1")).toBe(false);
    expect(isSafeConfirmUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeConfirmUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
    expect(isSafeConfirmUrl("")).toBe(false);
    expect(isSafeConfirmUrl(undefined)).toBe(false);
  });
});

describe("viewer decision eligibility & error payload extractors", () => {
  it("strips user_session_only decisions and disables closed, blocked, overdue, and grace-expired items", () => {
    const userOnlyItem = mustDetail(MOCK_PENDING_2_ID);
    // Even if a mock/future payload listed `confirm` in `decisions`, `user_session_only` blocks it.
    const withLeakedConfirm: PendingDetailResult = {
      ...userOnlyItem,
      decisions: ["confirm", "reject"],
    };
    expect(viewerSubmittableDecisions(withLeakedConfirm)).toEqual(["reject"]);

    expect(viewerSubmittableDecisions(mustDetail(MOCK_PENDING_3_ID))).toEqual([]);
    expect(viewerSubmittableDecisions(mustDetail(MOCK_PENDING_7_ID))).toEqual([]);
    expect(viewerSubmittableDecisions(mustDetail(MOCK_PENDING_8_ID))).toEqual([]);

    const openDeletion = mustDetail(MOCK_PENDING_4_ID) as DeletionDetail;
    expect(viewerSubmittableDecisions(openDeletion, false)).toEqual(["cancel"]);
    expect(viewerSubmittableDecisions(openDeletion, true)).toEqual([]);
  });

  it("extracts structured payloads for confirmation_mismatch, item_closed, preview_outdated, and handle_expired", () => {
    const current = mustDetail(MOCK_PENDING_1_ID);
    const mismatchErr = new WebError(409, {
      error: { code: "confirmation_mismatch", message: "changed", current },
    });
    expect(extractConfirmationMismatchCurrent(mismatchErr)?.item_ver).toBe(current.item_ver);
    expect(
      extractConfirmationMismatchCurrent(new WebError(409, { error: { code: "item_closed" } })),
    ).toBeUndefined();

    const closedErr = new WebError(409, {
      error: {
        code: "item_closed",
        reason: "expired",
        expires_at: "2026-12-10T08:00:00.000Z",
      },
    });
    expect(extractItemClosedInfo(closedErr)).toMatchObject({
      reason: "expired",
      expiresAt: "2026-12-10T08:00:00.000Z",
    });

    const outdatedErr = new WebError(409, {
      error: {
        code: "preview_outdated",
        preview: { kind: "privacy", confirm: "dc_new_1", grace_until: "2026-12-29T00:00:00Z" },
      },
    });
    expect(extractPreviewOutdated(outdatedErr)?.confirm).toBe("dc_new_1");
    // Whole-slot preview is never accepted by privacy extractor.
    const slotOutdatedErr = new WebError(409, {
      error: { code: "preview_outdated", preview: { kind: "slot", confirm: "dc_slot_1" } },
    });
    expect(extractPreviewOutdated(slotOutdatedErr)).toBeUndefined();

    const executedErr = new WebError(410, {
      error: { code: "handle_expired", reason: "executed", deletion: MOCK_PENDING_4_ID },
    });
    expect(extractHandleExpiredDeletion(executedErr)).toBe(MOCK_PENDING_4_ID);
  });
});

describe("RequestGate race and 403-vs-404 protection for pending & privacy loaders", () => {
  it("aborts and drops a late PendingDetail response when switching from item A to item B", async () => {
    const reqA = deferred<Response>();
    const reqB = deferred<Response>();
    let signalA: AbortSignal | undefined;
    const itemA = mustDetail(MOCK_PENDING_1_ID);
    const itemB = mustDetail(MOCK_PENDING_2_ID);

    const client = new WebClient({
      fetch: async (input, init) => {
        const url = String(input);
        if (url.endsWith(MOCK_PENDING_1_ID)) {
          signalA = init?.signal ?? undefined;
          return reqA.promise;
        }
        return reqB.promise;
      },
    });

    const gate = new RequestGate();
    const view: { shown: string | null; errors: string[] } = { shown: null, errors: [] };

    const loadA = runPendingDetailLoad(gate, client, MOCK_PENDING_1_ID, {
      onStart: () => {},
      onSuccess: (d) => {
        view.shown = d.id;
      },
      onNotFound: () => {
        view.errors.push("not_found");
      },
      onUnauthorized: () => {},
      onError: (e) => {
        view.errors.push(e);
      },
      onFinally: () => {},
    });

    const loadB = runPendingDetailLoad(gate, client, MOCK_PENDING_2_ID, {
      onStart: () => {},
      onSuccess: (d) => {
        view.shown = d.id;
      },
      onNotFound: () => {
        view.errors.push("not_found");
      },
      onUnauthorized: () => {},
      onError: (e) => {
        view.errors.push(e);
      },
      onFinally: () => {},
    });

    expect(signalA?.aborted).toBe(true);

    // Resolve B first, then settle A late even if fetch ignored abort.
    reqB.resolve(jsonResponse(itemB));
    await loadB;
    expect(view.shown).toBe(MOCK_PENDING_2_ID);

    reqA.resolve(jsonResponse(itemA));
    await loadA;
    expect(view.shown).toBe(MOCK_PENDING_2_ID);
    expect(view.errors).toEqual([]);
  });

  it("maps only 404 to NotFound and surfaces 403 insufficient_scope as an error on PendingDetail", async () => {
    const client = new WebClient({
      fetch: async (input) => {
        const url = String(input);
        if (url.endsWith("pi_missing")) {
          return jsonResponse({ error: { code: "not_found", message: "missing" } }, 404);
        }
        return jsonResponse(
          { error: { code: "insufficient_scope", message: "user_session required" } },
          403,
        );
      },
    });

    const gate = new RequestGate();
    let notFoundCount = 0;
    const errors: string[] = [];

    await runPendingDetailLoad(gate, client, "pi_missing", {
      onStart: () => {},
      onSuccess: () => {},
      onNotFound: () => {
        notFoundCount += 1;
      },
      onUnauthorized: () => {},
      onError: (m) => errors.push(m),
      onFinally: () => {},
    });
    expect(notFoundCount).toBe(1);
    expect(errors).toEqual([]);

    await runPendingDetailLoad(gate, client, "pi_forbidden", {
      onStart: () => {},
      onSuccess: () => {},
      onNotFound: () => {
        notFoundCount += 1;
      },
      onUnauthorized: () => {},
      onError: (m) => errors.push(m),
      onFinally: () => {},
    });
    expect(notFoundCount).toBe(1);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("insufficient_scope");
  });

  it("enforces summary=true and deduplicates cursor pages in runPendingListLoad", async () => {
    const seenUrls: string[] = [];
    const page1 = MOCK_PENDING_ITEMS.slice(0, 2);
    const page2 = [mustListItem(1), mustListItem(2)];

    const client = new WebClient({
      fetch: async (input) => {
        const url = String(input);
        seenUrls.push(url);
        if (url.includes("cursor=cur_p2")) {
          return jsonResponse({ items: page2, total: 3 });
        }
        return jsonResponse({ items: page1, total: 3, next_cursor: "cur_p2" });
      },
    });

    const gate = new RequestGate();
    let items: PendingListItem[] = [];
    let nextCursor: string | undefined;

    await runPendingListLoad(
      gate,
      client,
      { status: "open" },
      {
        onStart: () => {},
        onSuccess: (res) => {
          items = res.append ? mergePendingListItems(items, res.items) : [...res.items];
          nextCursor = res.nextCursor;
        },
        onUnauthorized: () => {},
        onError: () => {},
        onFinally: () => {},
      },
    );
    expect(seenUrls[0]).toContain("summary=true");
    expect(items).toHaveLength(2);
    expect(nextCursor).toBe("cur_p2");

    await runPendingListLoad(
      gate,
      client,
      { status: "open", cursor: nextCursor },
      {
        onStart: () => {},
        onSuccess: (res) => {
          items = res.append ? mergePendingListItems(items, res.items) : [...res.items];
          nextCursor = res.nextCursor;
        },
        onUnauthorized: () => {},
        onError: () => {},
        onFinally: () => {},
      },
    );
    expect(items).toHaveLength(3);
    expect(new Set(items.map((i) => i.id)).size).toBe(3);
    expect(nextCursor).toBeUndefined();
  });

  it("surfaces 403 errors without calling onUnauthorized in runPrivacyDeletionPreviewLoad", async () => {
    const client = new WebClient({
      fetch: async () =>
        jsonResponse({ error: { code: "insufficient_scope", message: "not allowed" } }, 403),
    });

    const gate = new RequestGate();
    let unauthCalls = 0;
    const errors: unknown[] = [];

    await runPrivacyDeletionPreviewLoad(
      gate,
      client,
      MOCK_SOURCE_RECEIPT_ID,
      { sources: [MOCK_SOURCE_RECEIPT_ID] },
      {
        onStart: () => {},
        onSuccess: () => {},
        onUnauthorized: () => {
          unauthCalls += 1;
        },
        onError: (e) => errors.push(e),
        onFinally: () => {},
      },
    );

    expect(unauthCalls).toBe(0);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ status: 403, code: "insufficient_scope" });
  });
});
