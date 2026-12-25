// How long a kept connection may stay idle, for every HTTP server of saveslot.

import type { Server } from "node:http";

/**
 * Longer than proxies and load balancers usually keep a connection to a service idle (75 s at
 * most by default for the common ones), so that they close it and not saveslot: a request sent as
 * saveslot closes is lost. Longer, too, than the process may be held up by one piece of work: Node
 * closes the connections past their limit before it reads what came on them meanwhile, and its
 * default is 5 s.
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
