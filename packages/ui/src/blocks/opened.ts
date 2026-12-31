// Which blocks the person opened (all rows of a table, the whole of a text), known by the blocks' IDs, so
// that a host can put them back when it shows the Artifact anew.

import { createContext, useContext, useEffect, useState } from "react";

export interface OpenedBlocks {
  /** Opened when the block is first drawn. */
  readonly at: (id: string) => boolean;
  readonly tell: (id: string, opened: boolean) => void;
}

export const Opened = createContext<OpenedBlocks | undefined>(undefined);

/** As `useState(false)`, of a block that may have been open before. */
export function useOpened(id: string) {
  const blocks = useContext(Opened);
  const [opened, setOpened] = useState(() => blocks?.at(id) ?? false);
  useEffect(() => {
    if (!opened) return;
    blocks?.tell(id, true);
    return () => blocks?.tell(id, false);
  }, [blocks, id, opened]);
  return [opened, setOpened] as const;
}
