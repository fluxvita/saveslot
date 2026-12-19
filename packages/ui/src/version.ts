// The components' version, and whether the layout editor may edit against a service: only when
// both are the same minor version (the editor does not edit across versions; elsewhere it is
// read-only and asks for an upgrade).

import pkg from "../package.json" with { type: "json" };

/**
 * The version these components ship with, from their package.json. While the package is private
 * Changesets does not move it, so it is kept at the fixed group's version by hand; once the package
 * joins the fixed group it moves with the group. A test checks it against the `@fluxvita/saveslot`
 * package's minor version.
 */
export const UI_VERSION: string = pkg.version;

/** `major.minor` of a version (`0.6.0`, `0.6.0-rc.1`), or undefined when it is not one. */
function minorOf(version: string): string | undefined {
  const m = /^(\d+)\.(\d+)\.\d+(?:[-+].*)?$/.exec(version);
  return m === null ? undefined : `${m[1]}.${m[2]}`;
}

/**
 * Whether the layout editor may edit against a service of `serviceVersion`: the same major and
 * minor as `uiVersion`. A version that cannot be read is not the same.
 */
export function editsAgainst(serviceVersion: string, uiVersion: string = UI_VERSION): boolean {
  const service = minorOf(serviceVersion);
  return service !== undefined && service === minorOf(uiVersion);
}
