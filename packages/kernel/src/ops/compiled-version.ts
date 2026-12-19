// The `v` of a `schema.compiled` the kernel writes, held to the storage format it writes it at
// (09-event-format §5.5 «v = 5: display names»; 02-architecture §8): a display name is written
// only for a tenant at storage format 8 or later, which the previous release refuses to open, so
// that during a rolling update no older process reads or rewrites one.

import { compiledEventVersion } from "@fluxvita/saveslot-contract-core";
import { STORAGE_FORMAT_VERSION } from "../store/format-v1.ts";

/** The storage format from which a `schema.compiled` at `v` = 5 (a display name) is written. */
export const LABELS_FROM_STORAGE_FORMAT = 8;

/** Whether a kernel writing at `storageFormat` may write display names. */
export const labelsWritable = (storageFormat: number): boolean =>
  storageFormat >= LABELS_FROM_STORAGE_FORMAT;

/**
 * `compiledEventVersion`, refusing a `v` = 5 at a storage format before 8: a kernel built so is a
 * defect (display names taken back to a release that cannot keep its predecessor from reading them).
 */
export function compiledEventV(
  ...[compiled, changes, storageFormat = STORAGE_FORMAT_VERSION]: [
    ...Parameters<typeof compiledEventVersion>,
    number?,
  ]
): ReturnType<typeof compiledEventVersion> {
  const v = compiledEventVersion(compiled, changes);
  if (v === 5 && !labelsWritable(storageFormat))
    throw new Error(`a display name at storage format ${storageFormat}: written only from 8`);
  return v;
}
