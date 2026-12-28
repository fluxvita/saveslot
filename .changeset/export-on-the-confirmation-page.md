---
"@fluxvita/saveslot": minor
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot-server": minor
---

In server mode, an export asked for in the web viewer or in a deployer's own front end is downloaded from the confirmation page. It no longer needs the command line. The person signs in again and presses "Download", and the file goes from the service to their browser; the front end gets neither the file nor an address for it.

- One confirmation gives one download. One that breaks off is not resumed: start again where it was asked for.
- The file is not encrypted, and the page says so. For an encrypted file, or a large one over a poor connection, `saveslot approve <id> -o <file> [--encrypt]` works as before.
- `executed` for an export means that the download began. A front end should say that, and not that the export is complete.
