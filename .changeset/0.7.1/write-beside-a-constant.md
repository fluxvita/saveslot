---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

While a deletion that takes the write a row began with is pending, a row that still has a value, by later writes or by a constant a schema change filled in, can be written to and revoked again. 0.7.0 refused every such request (`not_in_this_version`), for example where a deleted sentence gave a row two required fields with an end date and two later ones each changed one of them. Nothing stored was lost, and cancelling the deletion lifted it. Once the deletion was carried out, every request to such a row was refused for good (`executed_deletion_on_row`), in 0.6.2 too; one that has read the row since is now judged by the usual rules. Such a row still cannot be named as a premise or by a `ref` field.
