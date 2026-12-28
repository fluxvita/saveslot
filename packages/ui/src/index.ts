// The Artifact components shared by the web viewer and a deployer's console
// (docs/zh-CN/process/decisions/web-parts-for-host-consoles.md): they take contract data as
// properties and emit events; they fetch nothing, hold no credential, have no router and touch no
// storage. Their texts and value formatting are in ./i18n.ts.

// The contract's and the Spec's types the components' properties and these functions take, for a host
// to name them: with pnpm, a host that does not depend on those packages itself cannot import them.
export type { ParamDecl } from "@fluxvita/saveslot-artifact";
export type {
  ArtifactEvaluation,
  ArtifactPatchOp,
  ParamValue,
} from "@fluxvita/saveslot-contract";
export { ArtifactView } from "./artifact-view.tsx";
export { ArtifactBlocks } from "./blocks/ArtifactBlocks.tsx";
export {
  ARTIFACT_STYLES,
  type ArtifactStyle,
  buildEChartsTheme,
  isArtifactStyle,
  normalizeArtifactStyle,
  type ThemeMode,
} from "./blocks/chart-theme.ts";
export { isParamDecl, KNOWN_SPEC_VERSION, specTooNew } from "./blocks/spec-guards.ts";
export { getStrings, type UiStrings, type ViewerLocale } from "./i18n.ts";
export { LayoutEditor, type LayoutUpdate } from "./layout-editor.tsx";
export { currentParams, Freshness, ParamsBar, paramsDeclared, paramsShown } from "./params.tsx";
export { editsAgainst, UI_VERSION } from "./version.ts";
