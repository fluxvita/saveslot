# @fluxvita/saveslot-connector-ts

## 0.1.0

### Minor Changes

- bcd1284: A release of the connector SDK on a version line of its own, apart from the saveslot packages. `revoke(records)` tells connector-core that the source deleted records, by their source key (the service itself does not take revokes by source key yet). Tables and fields may say what they are called in people's languages (`labels`, by BCP 47 language tag), and `commonFields` gives ready-made fields many sources share with their labels (`start_at`, `end_at`, `source_app`, `device`); connector-core keeps the labels for the host, and against the service itself, which keeps none, `init` makes the slot without them.
