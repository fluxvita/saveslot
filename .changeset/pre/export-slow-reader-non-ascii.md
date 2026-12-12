---
"@fluxvita/saveslot-server": patch
---

An export is no longer cut off while its reader is still reading. When the log held text outside ASCII and the reader was slower than the service (on macOS local mode, nearly always past a near-empty store; on any OS with a slow reader), the service waited for a socket drain that never came and cut the export after 30 s. Lines are now written as bytes, so the service waits only while the reader has really stopped taking them.
