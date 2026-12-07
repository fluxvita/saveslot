// A provider of linked tables for tests: every call answered "not supported", for a case to replace
// the ones it uses.

import type { LinkedProvider } from "./provider.ts";

export function unsupportedProvider(): LinkedProvider {
  const no = async () => ({ outcome: "unsupported" as const });
  return { resolve: no, read: no, catalog: no, channels: no, channelTables: no };
}
