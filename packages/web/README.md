# @fluxvita/saveslot-web

The web viewer: a browser application, built into static files and served by the SaveSlot service on an origin of its own, calling the service through `/web/…`. The mechanism (the two origins, web sessions, local access, response headers) is in [`docs/spec/13-web-viewer/`](../../docs/spec/13-web-viewer/README.md); Artifacts and their blocks in [`docs/spec/12-artifacts/`](../../docs/spec/12-artifacts/README.md). Pages and visual design are not in the specification.

This package is private: the service carries its built files (the npm entry package and the container image). It contains the Artifact list and detail pages, the 16-block renderer (with lazy-loaded ECharts 6 charts), a typed client of `/web/…`, and a mock of the service for local development. For the block visual design and six-state presentation, see [`visual-spec.md`](visual-spec.md); for the chart library decision, see [`docs/zh-CN/process/decisions/artifact-chart-library.md`](../../docs/zh-CN/process/decisions/artifact-chart-library.md) (Chinese).

## Run it

From the repository root:

```sh
pnpm install
pnpm --filter @fluxvita/saveslot-web dev
```

Then open the address Vite prints. The dev server answers `/web/…` from a mock (`src/mock/`), so no SaveSlot service is needed. `SAVESLOT_WEB_MOCK` picks what the mock plays: a mode and a state, separated by commas.

| `SAVESLOT_WEB_MOCK` | What the page meets |
|---|---|
| (unset), `local` | Local mode: open `/#code=anything` to redeem a code as `saveslot open` would; the short-lived token is kept in memory, so a reload signs out. Three Artifacts: one that evaluates, one whose query fails (`broken`), one whose slot was removed (`source_removed`) |
| `server` | Server mode, signed in: the session carries a CSRF token; every non-GET request must send it, and a GET that sends it is checked by it |
| `server,unauthenticated` | Server mode, signed out: `401` with `login`. "Sign in" goes through the whole sign-in (below): the mock plays the login entry `/oauth/web` and checks the `code_verifier` when the code is redeemed |
| `unauthenticated` | Local mode, as above (a request without the token is `401` without `login`) |
| `server,csrf_once` | The first non-GET request is refused with `csrf_mismatch`; the client reads the session again and sends it once more |
| `code_used` | Redeeming a one-time code (`#code=…` in the address) answers `code_used` |

For example `SAVESLOT_WEB_MOCK=server,csrf_once pnpm --filter @fluxvita/saveslot-web dev`. The mock keeps its state (codes issued, signed in or not) until the dev server restarts. The mock's Artifacts are in `src/mock/fixtures.ts`, typed by the contract's types: when the contract changes, a fixture that no longer fits fails the type check. Asking for the same Artifact's evaluation again with its `etag` answers `not_modified`. The mock's `activity` is a long poll the developer drives: `POST /web/__mock/activity` with an entry's fields (`{"slot_id": "sl_3333333333333333", "tables": [{"table_id": "t_aaaaaaaaaaaaaaaa"}]}`; a `write` by default) adds an operation, wakes the waiting poll and changes the `etag` of the Artifacts of that slot, and `{"restore": true}` plays a restore (`410 handle_expired`); tests use `appendMockActivity` and `restoreMockActivity`. Like the service, it lets four long polls wait at once and answers a fifth `429` `busy`.

Once the service serves the viewer, the same pages run against it (`saveslot open` in local mode; `SAVESLOT_WEB` and `SAVESLOT_WEB_ORIGIN` in server mode).

## Build

```sh
pnpm --filter @fluxvita/saveslot-web build
```

Writes `dist/app/`: `index.html` without a hash, `.vite/manifest.json`, and scripts and styles under `assets/` with a build hash (01-origins §3: the hashed files are cached for good, the entry page is not).

## What a page must keep to

- **The Content-Security-Policy** (01-origins §3) has `script-src 'self'` and `style-src 'self'`, with no `'unsafe-inline'` and no `eval`. No inline `<script>`, no `<style>` element, no `style` attribute and no `on…` attribute in the HTML, and no HTML string that carries them. Styles go in CSS files, or are set through the DOM (`element.style.…`, which is CSSOM and allowed); React's `style={…}` sets them that way. `src/dist.test.ts` builds the viewer and fails when a page has inline code.
- **User content is plain text** (01-origins §4): names, values, an Artifact's title and text, query results. Render it as React text; never through `dangerouslySetInnerHTML`, `innerHTML` or a library option that takes HTML.
- **No remote resources**: no web fonts, images, icons or scripts from elsewhere; everything is bundled.
- **Trimmed by capability**: what to show is decided from `WebSession.mode` and `features` only (02-sessions §5), never by guessing the deployment.
- **Dependencies**: this package may import `@fluxvita/saveslot-contract` (types) and `@fluxvita/saveslot-artifact` (the Spec's structure and checks), never the service layer or the kernel; `pnpm deps` enforces it.

### Charts

The block renderer, in `@fluxvita/saveslot-ui` (`packages/ui/src/blocks/`), uses a hybrid of tree-shaken ECharts 6 (`packages/ui/src/blocks/ChartBlocks.tsx`, lazy-loaded via `React.lazy`, for `line`, `area`, `bar`, `stacked_bar`, `scatter`, and `donut`) and native React/CSS (`packages/ui/src/blocks/NativeChartBlocks.tsx` for `hbar` and `funnel`, plus `packages/ui/src/blocks/DataBlocks.tsx` for `goals`, `calendar`, `board`, and `spans`). Under the policy above:

- render ECharts to Canvas (`renderer: "canvas"`), which sets styles through CSSOM/Canvas only;
- tooltips use `tooltip.renderMode: "richText"` with `confine: true` so ECharts never builds HTML strings with inline `style` attributes, and every user/data string is passed through `escapeRichText` (`packages/ui/src/blocks/chart-theme.ts`) to neutralize `{`, `|`, and `}`;
- themes and colours go through ECharts' options (`buildEChartsTheme`) or CSS files, not inline `<style>`;
- import only the chart types and components used (`echarts/core` in `packages/ui/src/blocks/echarts-setup.ts`), keeping the main bundle free of ECharts for list pages and chart-free Artifacts.

See [`visual-spec.md`](visual-spec.md) for the six-state visual matrix and [`docs/zh-CN/process/decisions/artifact-chart-library.md`](../../docs/zh-CN/process/decisions/artifact-chart-library.md) (Chinese) for the chart library comparison.

## Signing in

`src/boot.ts` runs once when the page loads, before React (which may run an effect twice):

- **Local mode** (03-local-access §2): `saveslot open` opens the page with `#code=…`; the code is redeemed alone, once, and the short-lived token kept in memory.
- **Server mode** (02-sessions §2.1): on a `401`, "Sign in" makes a `code_verifier`, keeps it and the path in this tab's `sessionStorage`, and goes to the login entry with its S256 digest (`src/signin.ts`). Back with `#code=…`, the code is redeemed with that verifier, once, and the page returns to the path kept.
- A redemption is never retried, not even on `csrf_mismatch`: a second redemption voids the session the first one gave. When it fails, what was kept is dropped and the page offers to sign in again.

## The calls

`src/client.ts` is a typed client of `/web/…`. Each `/web` path is `/web` followed by the `/v1` path of the same operation, with the contract's parameters and results (02-sessions §3; [`05-surfaces`](../../docs/spec/05-surfaces.md) §14 "Endpoints"):

| Call | Route | Contract types |
|---|---|---|
| `readSession`, `redeem`, `logout` | `GET`/`POST /web/session`, `POST /web/logout` | `WebSession` (`src/session.ts`, from 02-sessions §5) |
| `listArtifacts` | `GET /web/artifacts` | `ArtifactListResult` |
| `getArtifact` | `GET /web/artifacts/{id}` | `ArtifactGetResult` |
| `evaluateArtifact` | `POST /web/artifacts/{id}/evaluate`, `If-None-Match` | `ArtifactEvaluateResult` (`not_modified` with a 200, never a 304) |
| `artifactHealth` | `GET /web/artifacts/{id}/health` | `ArtifactHealthResult` |
| `activity` | `GET /web/activity` (`after` written `<seq>:<restore_count>` or `end`, `wait_ms`) | `ActivityFeedResult` |
| `updateArtifact`, `restoreArtifact`, `deleteArtifact` | `PATCH`, `POST …/restore`, `DELETE` | `ArtifactWriteResult`, `ArtifactDeleteResult` |

A refused call throws `WebError` with its status, `code` and `reason`; `csrf_mismatch` is retried once after reading the session again, for the same user only. A client is one user's: another user's pages, and a session begun again, have a client of their own (`fresh`).

### Settled, and what may change

Settled: the Artifact specification (`12-artifacts/`: the Spec, the blocks, evaluation, the lifecycle); the contract's Artifact types (04-contract-types §10, `packages/contract/src/artifacts.ts`); the `/v1` routes of the Artifact operations (05-surfaces); `@fluxvita/saveslot-artifact`.

May still change, while `13-web-viewer/` is under review: `WebSession`'s fields, the `/web` endpoints and their error codes and what a page does with them (02-sessions §5), local access (03-local-access), and the rule that a web session cannot change an Artifact's query part (`queries_need_agent`, with `queries_same` on revisions). Two points are decided but not in the spec yet:

- **`POST /web/session` answers `{session, token?}`** in both modes: the session, and in local mode only the short-lived token, apart from `WebSession` (a credential does not travel with the description of the session; `GET /web/session` gives `WebSession` as it is). Settled; it goes into the spec with local access, and the client and the mock follow it now.
- **`artifact.get`'s parameter values in its query string**: still open, to be settled with the HTTP surface of the Artifact operations. Until then the client passes parameters to `evaluateArtifact` only, in its request body.

## Refreshing with the data

An open Artifact page refreshes from `activity` (02-sessions §3.1), in three parts:

- `src/activity-hub.ts`: the browser's one long poll. A Web Lock picks the page that polls; a `BroadcastChannel` carries its entries, its position and a restore to the other pages, and when it closes or its session ends another page takes over from the last position it sent. Both are named after the signed-in user. Where either is missing, each page polls on its own. `src/activity-hub.browser.test.ts` holds the takeover in Chromium.
- `src/evaluation-share.ts`: one evaluation for the pages showing the same Artifact with the same parameters. A Web Lock picks the page that evaluates, and a `BroadcastChannel` gives its result, or its refusal, to the others, which count it as their own.
- `src/identity.ts`: a page learns that another tab signed in as another user, and becomes that user's. What keeps it from showing that user's data before it has learnt it is the CSRF token the client sends with every request, a GET too.
- `src/artifact-refresh.ts`: which entries concern an Artifact (its slot; the tables of its last evaluation, or any write of the slot when it named none; schema changes, slot changes and deletions there), and when the one evaluation they ask for is made (2 seconds after the first, 30 seconds after the last evaluation, after `retry_after`; nothing in the background or under a drawer; the hourly check only in the foreground).

## Layout

| Path | What |
|---|---|
| `index.html`, `src/main.tsx` | The entry page and the application's mount |
| `src/App.tsx` | Top-level router, session lifecycle, theme and locale state |
| `src/components/` | Viewer shell (`TopBar`), `ArtifactListPage`, `ArtifactDetailPage`, drawers (`RevisionsDrawer`, `HealthDrawer`, `LayoutEditorDrawer`, `DeleteConfirmModal`), and `AuthViews` |
| `src/styles/` | Viewer chrome (`viewer.css`). The design tokens (`tokens.css`) and block styles (`blocks.css`) are in `@fluxvita/saveslot-ui` (`packages/ui/src/styles/`), imported first by `src/styles.css` |
| `@fluxvita/saveslot-ui` | The 16-block Artifact renderer (`ArtifactBlocks`), lazy ECharts 6 chunk (`ChartBlocks`, `echarts-setup`), pure palette/axis/escape helpers (`chart-theme`), native charts (`NativeChartBlocks`), data blocks (`DataBlocks`), and `StateParts`, in `packages/ui/src/blocks/` |
| `src/i18n.ts` | The viewer's own texts; the components' texts, value formatting and `marks_summary` helpers come from `@fluxvita/saveslot-ui/i18n`, which it re-exports. The JSON Patch builders for layout edits are `@fluxvita/saveslot-ui/layout-patch` (their test stays here, `src/layout-patch.test.ts`) |
| `src/client.ts`, `src/session.ts` | The client of `/web/…` and the `/web`-only types |
| `src/activity-hub.ts`, `src/evaluation-share.ts`, `src/artifact-refresh.ts` | Refreshing with the data (above) |
| `src/mock/` | The mock of `/web/…` the dev server serves, and its fixtures |
| `browser/` | The page `src/activity-hub.browser.test.ts` loads in Chromium |
| `src/csp.ts` | The check of built pages for inline code |
| `visual-spec.md` | Look-only visual specification and six-state matrix for all blocks |
| `vite.config.ts` | The build and the dev server with the mock |

Tests run with the repository's tests (`pnpm test`, or `pnpm exec vitest run packages/web` from the root).
