---
"@fluxvita/saveslot-ui": minor
---

The theme's custom properties are renamed from `--ss-*` to `--ssui-*`, so a host page's own properties of the old names (a console's `--ss-row` or `--ss-ink`) and the components' no longer override each other. A host that overrides the theme renames its overrides the same way (`--ss-ink` becomes `--ssui-ink`). The types the components' properties take (`ArtifactEvaluation`, `ParamValue`, `ParamDecl`, `ArtifactPatchOp`) are exported from the package's root entry.
