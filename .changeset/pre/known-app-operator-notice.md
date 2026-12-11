---
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-daemon": minor
---

Server mode: an entry of `SAVESLOT_KNOWN_APPS` can name the company that runs the app (`operator`, 1 to 120 characters) and carry the deployment's notice per page language (`notice`, `{"en": "…", "zh-CN": "…"}`, each 1 to 1000 characters on one line, plain text with at most one `https` link). The authorization page shows the operator with the app's name and the notice under it, in the page's language, else English, else the one given; only for a request matched to the entry by a host the page vouches for. An entry with an unknown key, an over-long field, a control or invisible format character, an unknown language or a link that is not `https` refuses the start, naming the entry. Without the fields the page is unchanged.
