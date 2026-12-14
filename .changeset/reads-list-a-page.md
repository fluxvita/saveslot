---
"@fluxvita/saveslot-kernel": patch
---

`reads.list` reads only the page it returns. Before, every call read the whole read audit (every read record and every row of each) into memory and grouped it in quadratic time, so on a tenant with a large audit one call took several seconds and hundreds of megabytes and held the tenant's other requests behind it. The filters, the order and the page now run in SQL; only the page's reads are read, with the first 50 rows of each and the count of the rest. The reads, their order, `total` and `next_cursor` are as before, and a cursor from an earlier version goes on.
