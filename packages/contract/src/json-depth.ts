// How deep JSON text nests, told in one pass over the text before it is parsed (05-surfaces §13
// «Basic conventions»): a request body past the limit is refused as such, before anything walks
// it. JSON.parse holds deep nesting, but JSON.stringify, structuredClone and every recursive walk
// of what it gives run out of stack long before the body limit: refused here, none of them meets it.

/** How deep a request body's objects and arrays may nest, the body itself being the first. */
export const MAX_JSON_DEPTH = 64;

/**
 * Whether JSON text nests objects and arrays deeper than `max`: brackets counted outside strings
 * only, an escaped character inside a string skipped. Text that is not JSON is told nothing of: its
 * parse says what it is.
 */
export function nestsDeeperThan(text: string, max: number): boolean {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (c === 0x5c) i++;
      else if (c === 0x22) inString = false;
      continue;
    }
    if (c === 0x22) inString = true;
    else if (c === 0x7b || c === 0x5b) {
      depth++;
      if (depth > max) return true;
    } else if (c === 0x7d || c === 0x5d) depth--;
  }
  return false;
}
