---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-cli": minor
---

A log or an export holding an event type this saveslot does not know now asks for an upgrade instead of reporting a damaged log. The event format has versions: 1 is every event type and version up to 0.3.x, 2 adds what 0.4.0 adds. An export's manifest says the lowest version covering its events in `event_format`, so an export without the new shapes still says 1 and 0.3.x imports it as before, and one with them says 2, which 0.3.x refuses at the manifest as a file of a newer saveslot (`unsupported_format`, `newer_version`) before reading any event. An import checks that no event is above its segment's `event_format` (`unrecognized` otherwise), and resumed segments may each say their own; `saveslot import` no longer requires every file to have the first file's event format. `principal.scope_changed`, new in 0.4.0, is written at `v` = 2, the version that introduces it. An unknown event type at a `v` above the highest event format version is a log a newer saveslot wrote: `apply` and the replay comparison stop on it as an unknown version, and an import refuses it as `newer_version`; at a lower `v` it is still an invalid event.
