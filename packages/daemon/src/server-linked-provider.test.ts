// The provider of linked tables the server talks to (06-cli §4.1, `SAVESLOT_LINKED_PROVIDER_*`;
// 02-architecture §4 «The provider of linked tables»): none when not configured; the key read at start, a
// file not read, empty, or not a valid header value refusing the start, naming the file and never
// its content; one line ending at the end of the file not part of the key; one provider,
// `channels`, the key on its requests. Fictional names.

import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
    for (const content of ["", "\n", "\r\n"]) {
      writeFileSync(empty, content, { mode: 0o600 });
      await expect(readLinkedProvider(config(empty))).rejects.toThrow(
        new LinkedKeyRefused(`${empty} is empty`),
      );
    }
  });

  it("checked as every secret file of the server: open to others, not a file, a named pipe: refused, never waiting", async () => {
    const open = join(dir, "open-key");
    writeFileSync(open, "k-from-file\n", { mode: 0o600 });
    chmodSync(open, 0o644);
    await expect(readLinkedProvider(config(open))).rejects.toThrow(
      new LinkedKeyRefused(`${open} is open to others`),
    );
    const folder = join(dir, "a-folder");
    mkdirSync(folder);
    await expect(readLinkedProvider(config(folder))).rejects.toThrow(
      new LinkedKeyRefused(`${folder} is not a file`),
    );
    // A named pipe with no writer: opened without waiting, so the start is refused, not held up.
    const pipe = join(dir, "a-pipe");
    execFileSync("mkfifo", ["-m", "600", pipe]);
    await expect(readLinkedProvider(config(pipe))).rejects.toThrow(
      new LinkedKeyRefused(`${pipe} is not a file`),
    );
  });

  it.each([
    ["a CR inside", "k-secret-part\rmore-secret"],
    ["a line feed inside", "k-secret-part\nmore-secret\n"],
    ["a non-ASCII quote", "\u201ck-secret-part\u201d"],
    ["a space inside", "k-secret-part more-secret"],
    ["two line endings at the end", "k-secret-part\n\n"],
    ["a tab", "k-secret-part\t"],
  ])(
    "a key with %s: not a valid header value, refused, nothing of it in the message",
    async (_, content) => {
      const file = join(dir, "bad-key");
      writeFileSync(file, content, { mode: 0o600 });
      const e = await readLinkedProvider(config(file)).then(
        () => undefined,
        (x: unknown) => x,
      );
      expect(e).toEqual(new LinkedKeyRefused(`${file} is not a valid header value`));
      expect(String((e as Error).message)).not.toContain("secret");
    },
  );

  it.each([
    ["a line feed", "k-from-file\n"],
    ["a CR LF", "k-from-file\r\n"],
    ["no line ending", "k-from-file"],
  ])("a key file ending with %s: the key without it", async (_, content) => {
    const file = join(dir, "ok-key");
    writeFileSync(file, content, { mode: 0o600 });
    let auth: string | null = null;
    const fetch = (async (_url: string, init: RequestInit) => {
      auth = new Headers(init.headers).get("authorization");
      return new Response(JSON.stringify({ interface_versions: [1], calls: [] }), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    const p = (await readLinkedProvider(config(file), { fetch }))?.("channels");
    await p?.resolve({
      tenant: `tn_${"7".repeat(26)}` as never,
      target: "sleep",
      caller: { principal: `u_${"1".repeat(26)}` as never, kind: "user", allSlots: true },
    });
    expect(auth).toBe("Bearer k-from-file");
  });

  it("configured: one provider, channels, sending the key read from the file", async () => {
    const file = join(dir, "key");
    writeFileSync(file, "k-from-file\n", { mode: 0o600 });
    const seen: { url: string; auth: string | null }[] = [];
    const fetch = (async (url: string, init: RequestInit) => {
      seen.push({ url, auth: new Headers(init.headers).get("authorization") });
      return new Response(JSON.stringify({ interface_versions: [1], calls: [] }), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    const providers = await readLinkedProvider(config(file), { fetch });
    expect(providers?.("elsewhere")).toBeUndefined();
    // Its names, as a draft naming another is told them.
    expect(providers?.names).toEqual(["channels"]);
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
