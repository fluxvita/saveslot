---
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

In local mode, when the backup made before a storage format upgrade could not be made, `saveslot start` said that this version cannot upgrade the store. It now says that the backup was not made, that nothing was upgraded and the data was not changed, why (not enough space, no permission, a symbolic link, or an earlier backup of other data, with its path, to be moved and not deleted), and to start again once that is dealt with. A backup that takes longer than a minute no longer makes `saveslot start` give up waiting, and `saveslot mcp` answers as during the rest of the upgrade meanwhile.
