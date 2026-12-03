---
"@fluxvita/saveslot-store-pglite": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

On a Linux without glibc, such as Alpine, a command that takes the local home's lock (`init`, `start`, `stop`, `status`, `setup`) no longer ends in a stack trace: it says in one line that the lock cannot be taken on this platform and that macOS, or Linux with glibc, is needed, and exits with code 5. Commands that take no lock run as before.
