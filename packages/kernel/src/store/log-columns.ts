// How the log's tables hold an event header hash and a block checksum (02-architecture §8
// «Storage format v1», «How hashes and checksums are stored»): 64 lowercase hex characters, all the kernel writes, as 32
// bytes; any other text (upper case, not hex, another length: only from corruption or an old
// defect) as it is, in the nullable text column beside, never decoded. Read back, both give the
// same text, so what export writes and what verify reports do not depend on the column.
//
// The normal read and write path's. The step from format 5 keeps its own copy
// (../upgrade/log-tables.ts), as it keeps its own readers.

/** The text column beside each byte column. */
const TEXT_COLUMN = { header_hash: "header_hash_text", checksum: "checksum_text" } as const;

export type HashColumn = keyof typeof TEXT_COLUMN;

/** Whether `text` is stored as bytes: 64 lowercase hex characters. */
export function storedAsBytes(text: string): boolean {
  return /^[0-9a-f]{64}$/.test(text);
}

/**
 * SQL for the text of hash column `col` of the row aliased `a` (`log_events` for `header_hash`,
 * `log_content` for `checksum`): the bytes in lowercase hex, else the stored text; NULL when the
 * block has neither (removed, or a placeholder).
 */
export const hashText = (a: string, col: HashColumn): string =>
  `COALESCE(${a}.${TEXT_COLUMN[col]}, encode(${a}.${col}, 'hex'))`;

/**
 * The two parameters a hash text is written as: the hex text the byte column decodes
 * (`decode($n, 'hex')` in the statement), and the text column's value; each NULL when the other
 * holds it, both NULL for NULL.
 */
export function hashParams(text: string | null): readonly [string | null, string | null] {
  if (text === null) return [null, null];
  return storedAsBytes(text) ? [text, null] : [null, text];
}
