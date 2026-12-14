---
"@fluxvita/saveslot-kernel": patch
---

`query` on a table of no time type reads only its page. Before, every page selected every row of the table, built the shown rows and their sort keys for all of them, and only then cut the page, so a table of a few thousand large rows cost the whole table on each call. The default order's first key, a row's `ver`, is the business table's `last_ver` column (kept by every change to the row since storage format 6), so the first page and the later ones are now read in SQL, a page and one more, with the total counted apart. The rows, their order, `total` and `next_cursor` are as before, and a cursor from an earlier version goes on.
