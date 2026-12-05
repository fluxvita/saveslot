---
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot": minor
---

`saveslot server user list` works with the external login configured: one line per account that has signed in here, sorted by issuer and account ID, giving the account ID, its state (`active` or `disabled`), its tenant with the tenant's state (or none, when the first sign-in stopped before the tenant was made; the next sign-in makes it), and the issuer. With no account signed in yet it says so. It exits 5 when the control plane's or the external login's tables are missing or of another format, and 7 when the control database cannot be reached, as `disable` and `enable` by `--subject` do.
