// The page the browser test of the activity hub loads (../src/activity-hub.browser.test.ts): it
// signs in to the mock (local mode), joins this browser's one long poll with the browser's own
// Web Locks and BroadcastChannel, and keeps what it hears and its part in `window` for the test.

import { activityHubFor } from "../src/activity-hub.ts";
import { WebClient } from "../src/client.ts";

interface Probe {
  start?: { seq: number; restore_count: number } | null;
  role: string;
  heard: number[];
  resyncs: number;
  unauthorized: number;
}
const probe: Probe = { role: "idle", heard: [], resyncs: 0, unauthorized: 0 };
(window as unknown as { __hub: Probe }).__hub = probe;

const client = new WebClient();
const session = await client.redeem(
  new URLSearchParams(window.location.search).get("code") ?? "browser-test",
);
const hub = activityHubFor(client, session.user.id);
const sub = hub.subscribe({
  entries: (es) => probe.heard.push(...es.map((e) => e.seq)),
  resync: () => {
    probe.resyncs += 1;
  },
  unauthorized: () => {
    probe.unauthorized += 1;
  },
});
setInterval(() => {
  probe.role = hub.role;
}, 50);
probe.start = (await sub.start) ?? null;
