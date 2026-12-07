# @fluxvita/saveslot-schema-core

**Internal package of saveslot.** It is published only because `@fluxvita/saveslot` depends on it, at the same
version. Its interface is not promised to be stable on its own and may change in any release. To use saveslot,
install `@fluxvita/saveslot`.

Reading schema documents and checking the values a write carries, as the kernel does, for callers that do not
have the kernel and its storage. The kernel imports these rules from here, so what it accepts and refuses is what
a caller checks against. Pure functions and types; no storage, no restricted SQL (a document with a derived table
is compiled by the kernel).

Each directory is the part of the kernel module of its name and has its own entry (`/values`, `/time`, `/schema`,
`/request`; `/fold` is the folding of names); the package entry gives all of them.
