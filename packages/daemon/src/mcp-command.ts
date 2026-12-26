// `saveslot mcp` (06-cli §3 step 3, §4.1): its command line and the bridge it runs (./mcp-bridge.ts).
// A host starts one of these per connection and keeps it up, so it loads only what forwarding and
// starting the service need (./start.ts). The entry package imports this file alone for `mcp`; its
// mcp-memory.test.ts checks what is loaded.
//
// For this repository's own packages only (the entry in package.json is `./internal/mcp`): no part of
// what this package promises, and it may change or go in any release.

import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ConfigInvalid, readConfig } from "./config.ts";
import { socketFile } from "./home-files.ts";
import { runBridge } from "./mcp-bridge.ts";
import { type CommandIO, platformRefusal, start } from "./start.ts";
import { TEXTS } from "./texts.ts";
import { daemonVersion } from "./version.ts";

export { platformRefusal };

/** `saveslot mcp` with its arguments; resolves with the exit code. */
export async function mcpCommandLine(argv: readonly string[], io: CommandIO): Promise<number> {
  let values: {
    home?: string | undefined;
    help?: boolean | undefined;
    record?: string | undefined;
  };
  try {
    ({ values } = parseArgs({
      args: [...argv],
      options: {
        home: { type: "string" },
        help: { type: "boolean", short: "h" },
        record: { type: "string" },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (e) {
    io.err(TEXTS.usage((e as Error).message));
    return 2;
  }
  if (values.help === true) {
    io.out(TEXTS.commandHelp.mcp);
    return 0;
  }
  if (values.record === "") {
    io.err(TEXTS.usage("--record needs a file"));
    return 2;
  }
  const home = resolve(values.home ?? join(homedir(), ".saveslot"));
  return mcpCommand(home, io, values.record !== undefined ? resolve(values.record) : undefined);
}

/**
 * `saveslot mcp` on this process's stdin and stdout (see ./mcp-bridge.ts). stderr gets the
 * bridge's event lines only: the service it starts writes nothing there, its texts are dropped
 * (they may hold the home's path) and its exit code is what the bridge logs. The service is
 * started only with `mcp.autostart` on (its default). SIGTERM and SIGINT
 * exit at once, without waiting for what is in flight: that is how a host ends a session; so does
 * stdout breaking (exit 0 for EPIPE, 1 otherwise).
 */
export async function mcpCommand(home: string, io: CommandIO, record?: string): Promise<number> {
  const quit = () => process.exit(0);
  process.once("SIGTERM", quit);
  process.once("SIGINT", quit);
  // `mcp.autostart` (06-cli §3 step 3, §4.2). A config.toml start would refuse, or one that cannot
  // be read: no start is tried; it is said by a code, and the bridge runs all the same.
  let autostart = false;
  try {
    autostart = (await readConfig(home)).mcpAutostart;
  } catch (e) {
    io.err(TEXTS.mcpEvent(e instanceof ConfigInvalid ? "config_invalid" : "config_unreadable"));
  }
  const code = await runBridge({
    token: process.env["SAVESLOT_TOKEN"],
    stdin: process.stdin,
    stdout: process.stdout,
    log: io.err,
    autostart,
    startService: () => start(home, { out: () => {}, err: () => {} }, { untilUpgrading: true }),
    version: daemonVersion(),
    socketPath: socketFile(home),
    ...(record !== undefined ? { record } : {}),
    // Nothing can be written any more: what is left (a start being waited for) is not waited for.
    onStdoutBroken: (c) => process.exit(c),
  });
  process.stdin.destroy();
  return code;
}
