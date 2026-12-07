// The provider of linked tables the server talks to (06-cli §4.1, `SAVESLOT_LINKED_PROVIDER_*`;
// 02-architecture §4 «外部只读表的提供方»): none when not configured; the key read at start, a
// file not read or empty refusing the start, naming the file and never its content; one provider,
// `channels`, the key on its requests. Fictional names.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { ServerConfig } from "./server-config.ts";
import { LinkedKeyRefused, readLinkedProvider } from "./server-linked-provider.ts";

const dir = mkdtempSync(join(tmpdir(), "saveslot-linked-key-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const config = (keyFile?: string) =>
  ({
    ...(keyFile !== undefined
      ? { linkedProvider: { url: "http://channels.internal:8090", keyFile } }
      : {}),
  }) as unknown as ServerConfig;

describe("readLinkedProvider", () => {
  it("not configured: none", async () => {
    expect(await readLinkedProvider(config())).toBeUndefined();
  });

  it("a key file not read, or empty: refused, the file named, nothing of its content", async () => {
    const missing = join(dir, "missing");
    await expect(readLinkedProvider(config(missing))).rejects.toThrow(
      new LinkedKeyRefused(`${missing} cannot be read`),
    );
    const empty = join(dir, "empty");
    writeFileSync(empty, " \n");
    await expect(readLinkedProvider(config(empty))).rejects.toThrow(
      new LinkedKeyRefused(`${empty} is empty`),
    );
  });

  it("configured: one provider, channels, sending the key read from the file", async () => {
    const file = join(dir, "key");
    writeFileSync(file, "k-from-file\n");
    const seen: { url: string; auth: string | null }[] = [];
    const fetch = (async (url: string, init: RequestInit) => {
      seen.push({ url, auth: new Headers(init.headers).get("authorization") });
      return new Response(JSON.stringify({ interface_versions: [1], calls: [] }), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    const providers = await readLinkedProvider(config(file), { fetch });
    expect(providers?.("elsewhere")).toBeUndefined();
    const p = providers?.("channels");
    expect(
      await p?.resolve({
        tenant: `tn_${"7".repeat(26)}` as never,
        target: "sleep",
        caller: { principal: `u_${"1".repeat(26)}` as never, kind: "user", allSlots: true },
      }),
    ).toEqual({ outcome: "unsupported" });
    expect(seen).toEqual([
      { url: "http://channels.internal:8090/capabilities", auth: "Bearer k-from-file" },
    ]);
  });
});
