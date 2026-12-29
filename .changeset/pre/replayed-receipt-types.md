---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-client": minor
---

**Breaking for TypeScript callers**: `WriteResult` and `ResolveResult` are now unions told apart by `replayed`: `FirstWriteResult | ReplayedWriteResult`, `FirstResolveResult | ReplayedResolveResult`. The JSON is the same as before. A receipt given again (`replayed: true`) could already lack what a deletion took since; the types now say so. What to change:

- Look at `replayed` before reading, in `fields`, the `item`, `effective`, `current_ver`, `previous` or `impact` of a candidate or a part awaiting confirmation, or the `valid` of a part: in a replayed receipt each may be absent. After `if (r.replayed === true) …`, what is left is a first receipt, with these keys as they were.
- An entry of `ops` that is only `{ op_index }`, and `original_deleted`, are in a replayed receipt only. In a first receipt every entry of `ops` is an `OpResult`.
- `interface X extends WriteResult` no longer compiles, as an interface cannot extend a union: write `type X = WriteResult & { … }`, or extend one of the two. The same for `ResolveResult`.

`ReplayedOpResult` and `ReplayedFieldResult` are the types of an op's and a field's result in a replayed receipt.
