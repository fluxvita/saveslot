// Names compared (docs/zh-CN/spec/04-contract.md §1; 03-data-model/10 «Names are unique regardless of ASCII case»):
// one folding for every comparison of slot, table and field names, schema-core's, here at the
// lowest module the others reach (schema and request re-export it). `rules` keeps its own: it
// imports `store` only.

export { fold } from "@fluxvita/saveslot-schema-core/fold";
