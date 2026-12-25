---
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-server": patch
---

The sign-in page and the confirmation page carry the SaveSlot mark as the tab's icon, written in the page; Firefox no longer reports a blocked `/favicon.ico`. Their content security policy allows `img-src data:` for it, and nothing else that it did not.
