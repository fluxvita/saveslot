---
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

The web viewer's drawers and dialogs work with the keyboard and a screen reader: opening one moves the focus into it, the page behind cannot be reached until it closes, and closing it returns the focus to what opened it. Escape closes each of them but the layout editor, which holds an edit. An Artifact's layout drawer is no longer under the page's top bar, which hid its title and its Close button.
