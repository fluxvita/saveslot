---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

Over MCP, a slot's document (`slot_definition`), one item's detail (`pending_show`) and one source (`source_get`) larger than a result may be are refused, as before, but the refusal now says where to read them whole: the CLI command (`saveslot slot definition <slot>`, `saveslot pending show <pi_…> --json`, `saveslot source get <s_…> --json`) and the HTTP path, as 05 §3 says. A `slot_definition` with `draft` points to that draft's document, `GET /v1/drafts/<d_…>?slot=<slot>`, over HTTP only: no command reads it. None of the three takes a parameter that asks for less, so no way to narrow is given; `slot_definition` no longer points to `slot_describe`, whose output is not the document `slot_change` takes back.
