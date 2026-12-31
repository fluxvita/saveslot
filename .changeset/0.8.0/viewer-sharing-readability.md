---
"@fluxvita/saveslot": minor
---

Improve readability, hierarchy, and visual craft across the web viewer sharing UI:

- Reorder the sharing dialog so Access scope (`Specific people` vs `Anyone with the link`) comes first, fold the specific-people section when a page is public, hide add-person caveats until an address is entered, keep `shown_as` visible wherever people can be added, and promote `Copy link` to the primary footer action.
- Replace raw query/column dumps in the publish confirmation with a two-tier summary (highlighting no-sign-in, forwarding without view tracking, and—when a link existed before—that previous recipients can view again; followed by live-update/data-change wording and folded sections for `What they will see` and `Removal & caching`); `What they will see` lists visible blocks by title and page display labels while keeping every underlying query and real field name one step further in.
- Move paused-share notices inline onto the affected share row or public-link note with plain-language wording and direct `Review & resume` / `Resume all` actions, and merge the Artifact header sharing status into one quiet clickable tag.
- Add a borderless frosted-glass `Copy link` action to public sandboxed pages (`/s/#t=...`), trim the sandboxed attribution strip, remove the sidebar rail from the relay page (`/shared/open`), and align all sharing surfaces with the engineering drafting-line visual language in light, dark, and phone layouts.
