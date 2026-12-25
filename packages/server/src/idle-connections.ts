// How long a kept connection may stay idle, for every HTTP server of saveslot.

import type { Server } from "node:http";

/**
 * Whoever sends the requests should close an idle connection first: one sent as saveslot closes is
 * lost. This is longer than some proxies keep theirs by default (nginx: 60 s) and shorter than
 * others (Caddy: 2 minutes), whose limit has to be set below it (the self-hosting guide). Longer,
 * too, than the process may be held up by one piece of work: Node closes the connections past their
 * limit before it reads what came on them meanwhile, and its default is 5 s.
 */
export const IDLE_CONNECTION_MS = 80_000;

/**
 * Gives a server that limit. `headersTimeout` stays Node's: it bounds the sending of one request's
 * headers, not the wait for the next request. Whoever stops the server closes its idle
 * connections, those that become idle meanwhile too, or the stop waits for the limit.
 */
export function keepIdleConnections<S extends Server>(server: S): S {
  server.keepAliveTimeout = IDLE_CONNECTION_MS;
  return server;
}
