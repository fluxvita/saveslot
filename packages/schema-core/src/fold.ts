// Names compared (docs/zh-CN/spec/04-contract.md §1; 03-data-model/10 «Names are unique regardless of ASCII case»):
// one folding for every comparison of slot, table and field names, here and in the kernel, which
// imports it from this package. The kernel's `rules` keeps its own: it imports `store` only.

/** ASCII case folding: names are unique without ASCII case. */
export const fold = (s: string): string => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
