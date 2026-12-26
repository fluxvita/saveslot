// The `saveslot` command (docs/zh-CN/spec/02-architecture.md §11, 06-cli §2 «Relation to HTTP and MCP»):
// it only dispatches. `mcp` is a process a host keeps up for as long as it runs, so it loads its own
// code only, without the kernel, the storage or the other commands; those are loaded when one of them
// runs (./dispatch-all.ts). No import here but of types: what this file imports, `mcp` holds.

import type { CliIO } from "@fluxvita/saveslot-cli";

/** Runs one command line (without the program name); resolves with its exit code. */
export async function dispatch(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  io: CliIO,
): Promise<number> {
  if (argv[0] !== "mcp") return (await import("./dispatch-all.ts")).dispatchAll(argv, env, io);
  const { mcpCommandLine, platformRefusal } = await import(
    "@fluxvita/saveslot-daemon/internal/mcp"
  );
  const cmdIO = { out: (l: string) => io.out(`${l}\n`), err: (l: string) => io.err(`${l}\n`) };
  try {
    return await mcpCommandLine(argv.slice(1), cmdIO);
  } catch (e) {
    // The home's lock cannot be taken here (musl): said, not a stack trace.
    const refused = platformRefusal(e);
    if (refused === undefined) throw e;
    cmdIO.err(refused);
    return 5;
  }
}
