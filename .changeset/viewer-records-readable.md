---
"@fluxvita/saveslot": patch
---

In the web viewer, the pages of a table and of a record are made to be read by people:

- A record is called by its title (a field such as `title`, `name` or `topic`, else its key), with the ID beside it on its own page. A table is as wide as the window, with one line a record; the heading and the titles stay in place while the rest scrolls, and columns can be hidden. A click on a row opens the record beside the list, where the arrow keys go on to the next one; its page, with the history and the sources, is one click further. What says of what kind a record is has a color. On a phone the records are cards.
- Columns are made wider by dragging the edge of their heading and moved by dragging the heading itself. Both are kept on this device.
- The viewer opens on the Artifacts, with the navigation at the side and every page at the same width. IDs, versions and scopes are folded away, and states are said in words.
- A filter takes effect when it is added, changed or removed. Before, removing one left it in effect until the filters were applied again. Going back from a record finds the filters, the order, the page and the place in the list as they were, and a record has "Previous" and "Next".
- Reading, no records yet, nothing that matches and a failed read are told apart. A failure is said in a sentence, with its code after it.
- A record's empty fields and the evidence of its values are shown when asked for; its history names the sources of a write once.
- Slots, tables, records and the pages of the navigation are links, so they open in a new tab. Tabs answer to the arrow keys.
