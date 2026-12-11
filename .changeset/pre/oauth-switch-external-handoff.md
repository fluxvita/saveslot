---
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-service": minor
---

External login now forwards `prompt=login` (when requested or triggered by "Use another account") and validated `login_hint` values to `SAVESLOT_IDENTITY_LOGIN_URL`, completing end-to-end account switching with an external login provider. The device code verification page (`/oauth/device/verify`) now offers the same "Use another account" switch action (`decision=switch`), preserving `user_code` across re-authentication without counting against wrong-code limits.
