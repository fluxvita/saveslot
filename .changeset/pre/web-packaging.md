---
"@fluxvita/saveslot-daemon": minor
---

The service's package carries the web viewer's files (`dist/web`), with the build's manifest of its hashed files, so a release can turn the viewer on with `SAVESLOT_WEB=on`. The container image carries them too. The package grows by about 70 KB packed, 225 KB unpacked, at the viewer as it is now.
