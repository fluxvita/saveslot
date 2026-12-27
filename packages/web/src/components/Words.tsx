// Words that name a command, which is shown as one.

import { Fragment } from "react";

/** `text`, with what is between backticks as code. */
export function Words({ text }: { readonly text: string }) {
  return text.split("`").map((x, i) =>
    // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one text, in their order.
    i % 2 === 1 ? <code key={i}>{x}</code> : <Fragment key={i}>{x}</Fragment>,
  );
}
