# SaveSlot · Web viewer · 04 Components for host pages

English · [简体中文](../../zh-CN/spec/13-web-viewer/04-host-components.md)

The rendering of Artifacts, and the display parts of data browsing, are a component package published to npm, `@fluxvita/saveslot-ui`. A **host page** is a web page that renders these components: the viewer's own pages, and other front ends such as a deployer's console (it has nothing to do with an Agent's host). Why it is split this way, and which approaches were not chosen, is in the decision record [`web-parts-for-host-consoles.md`](../../zh-CN/process/decisions/web-parts-for-host-consoles.md).

## 1. One implementation

- An Artifact is drawn by the same component of the package wherever it is shown: in the viewer, opened on its own, or on another host page. The viewer, too, draws these parts only through the package and keeps no copy of its own.
- The package is in the fixed group, has the service's version and is released with it (how releases are published: [`../02-architecture.md`](../02-architecture.md) §11 "Publishing"). It depends on the contract's types for Specs, evaluation results and records, not on the server's packages.
- It ships ESM only. React and react-dom are peer dependencies; the chart library is its own dependency, and the chunks it loads on demand are in the package too. Its styles are the package's `styles.css` (`@fluxvita/saveslot-ui/styles.css`), which the host page imports.
- **A chart whose chunk does not load stays in its own card**: the card says that the chart did not load and that the page has to be loaded again; the other blocks, and the host page, are as they were.
- **It renders in a browser only, not on a server**: React's server rendering writes `style` attribute strings, which a policy with `style-src 'self'` blocks (§4; the viewer's policy, [`01-origins.md`](01-origins.md) §3).

## 2. What it covers, and what it does not

| Part | Contents |
|---|---|
| `ArtifactView` | One Artifact's parameter bar, evaluation instant and refresh, when the tables it uses last changed (below), and block grid (how blocks are drawn: [`../12-artifacts/02-blocks.md`](../12-artifacts/02-blocks.md)); the Artifact's title and description are drawn by the host page, in its own title area |
| `LayoutEditor` | The layout editor: changes the display part only, and produces a patch for `artifact.update` without submitting it (§3) |
| The display components of data browsing | The record table with its data marks, a row's history, an item's detail; they come in a later version, with the data browsing pages |

- **When the tables used last changed**: when the evaluation carries `tables_changed_at` ([`../12-artifacts/03-evaluation.md`](../12-artifacts/03-evaluation.md) §5), `ArtifactView` says "Tables used last changed <time>" beside the evaluation instant, in the same time zone as that. It does not say "data last written": a change of structure and a decision on an item count too, and a change need not affect this page. When a query read a linked table, "(linked tables not included)" follows the time; it goes by `linked` in the query results, so the words may be missing when a response over the limit left `linked` out. Where one line has no room for it, the whole sentence goes to the line under the evaluation instant, and is not cut off. Without `tables_changed_at` it says nothing.
- These parts' texts follow the `locale` the host gives. The look can be changed in two ways, neither of which changes the structure: with the default look, a host can override the CSS custom properties the package's documentation lists; or it gives the components a style ([`06-styles.md`](06-styles.md)).
- **Not covered**: fetching data and retrying, credentials and sessions, routing and navigation, the page's frame (top bar, side bar, title area), accounts and organizations, billing. These belong to the host page; the viewer does them in a layer of its own.
- Confirmations, reverification and sign-in that the user must do in person are not in the package: they are top-level pages on the service origin, and a host page only links to them (a new tab or a full-page navigation), never embeds them or rebuilds them from components.

## 3. Interface

- **The inputs are contract data only**: the Spec and its revision token (`artifact.get`), the evaluation result (`artifact.evaluate`, [`../12-artifacts/03-evaluation.md`](../12-artifacts/03-evaluation.md) §5), later records, histories and items; besides those, the `locale`, the theme, and for the editor the service's version (§6). The host page fetches this data over `/v1` with its own credential and hands it to the components. A kind of parameter the bar does not know is left out of the parameter-change event ([`../12-artifacts/01-spec-format.md`](../12-artifacts/01-spec-format.md) §7).
- **The outputs are events only**: a parameter changed (with the new values), a refresh, a pending item to open (its ID, from a block's data marks), a patch from the editor. The components make no request; the host page calls `/v1` itself on an event (an evaluation, `PATCH /v1/artifacts/{id}`), and opens the item itself; when it does not take that event, the marks show the item's ID as text.
- **Action blocks** ([`../12-artifacts/05-actions.md`](../12-artifacts/05-actions.md)): the host passes in the view, and enabling, running, undoing and changing the date are an event each. These operations are on `/web` only, so for now only the viewer can take them; a host page passes no view, and action blocks are not shown, only a line saying that one block is not shown.
- **The editor's patch** is the JSON Patch `artifact.update` takes ([`../04-contract.md`](../04-contract.md) §18 "Writes"). It addresses blocks by array index, checks the block's `id` with `test` before each change, and comes with the revision token it is based on (`base_rev`). If the Artifact has changed since `base_rev`, the update is refused (`artifact_outdated`) and the host page reads it again; the `test` on each change keeps an index that names another block from changing it. Either way nothing is applied. The editor never writes the whole Spec back and never touches the query part (`queries` and `params`); it changes only members it knows (such as `/blocks/<n>/<key>`, and members inside it) and moves blocks with `move`. It never writes out an object that, as read, held members it does not know, whether by replacing a whole block or by copying one, so it cannot silently drop keys a newer version saved.
- The names and shapes of the components' properties and events are in the package's documentation and types; the specification sets only the bounds above. Before 1.0 they may change with a minor version of the fixed group (§6).

## 4. What the package guarantees a host page

For rendering in a browser only. Each guarantee is held by a test written so that it can fail:

| Guarantee | Held by |
|---|---|
| **It produces no HTML**: whatever the input, user content enters the page only as text nodes, or through the DOM interface into allow-listed attributes (such as `title` and `aria-label`; the full list is in the package's documentation); never into `id`, `name`, `href`, `src` or `style` (which also blocks overriding globals through `id` and `name`). It builds no HTML strings, sets no `innerHTML`, does not read text as a link, Markdown or a URL, and chart tooltips use no HTML | The HTML interfaces (`innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `dangerouslySetInnerHTML`) are not allowed in the package's source; every block is rendered in a real browser under Trusted Types `'none'`, which also catches such calls inside dependencies; rendering a set of hostile inputs (titles, texts, column names and cells holding `<script>`, `<img onerror>`, `javascript:` links, an `id` named like a global, very long strings, control characters) adds no element or event attribute to the DOM, and user content appears in none of the attributes above |
| **It works under a strict content security policy**: `script-src 'self'`, `style-src 'self'`, no `eval`, with no violation reported. Styles are set through the CSSOM only, never as `style` attribute strings or inline `<style>` | Every core block is rendered in a real browser under such a policy while listening for `securitypolicyviolation`; there is none |
| **It stays inside the package, away from storage and other windows**: it loads only the files built into the package and contacts no other address; it reads and writes no cookie, `localStorage` or `sessionStorage`, posts no message to `window.parent` or another window, and does not navigate | Requests are intercepted, and any request for a file not in the package fails; the build output names no address but XML namespaces and the links to React's documentation in its messages, none of them fetched; probes injected before loading find no storage access, `postMessage` or navigation |
| **An invalid `locale` causes no error**: an invalid or unsupported one falls back to English and throws nothing | Rendering with invalid values |
| **What it does not recognize shows only a placeholder**, and the rest renders as usual (§6) | Rendering synthetic "future" outputs |

What tests cannot hold ("any input", upgrades of dependencies) is covered by the set of hostile inputs and by pinned dependency versions: every upgrade of a dependency runs the whole set again. A host page's own duties (§5) cannot be held by these tests; they are on the deployer's checklist.

## 5. What a host page must do

A host page's origin is outside the model of the two origins ([`01-origins.md`](01-origins.md) §1); its safety rests on the guarantees of §4 and the requirements here together. Where a host page does not do these, the guarantees of §4 do not give it the matching safety:

- The page that renders the components has a content security policy that allows no inline script and no `eval` (the viewer's policy: [`01-origins.md`](01-origins.md) §3).
- It does not show data the components were given through an HTML interface of its own (such as `dangerouslySetInnerHTML`).
- It hands the components only data the contract defines, and adds no field of its own to a Spec or a result.
- The identity provider's sign-in page is not on the same origin as the page that renders the components: on the same origin, a script injected into the page can control the sign-in window and read the password a person types, and the "recent sign-in" that reverification requires no longer holds.
- It does not use a credential outside reverification (such as a command-line user session the server side holds) to carry out high-consequence operations for the front end (those [`README.md`](README.md) lists).

## 6. Versions and compatibility

- **Display is additive only, in both directions**:
  - The package older than the service: where the service has saved or returned new block types, optional keys, enumeration values, kinds of parameter or result states, the components show a placeholder as [`../12-artifacts/01-spec-format.md`](../12-artifacts/01-spec-format.md) §7 sets out and render the rest as usual; where `spec_version` is newer than the package knows, the whole Artifact shows only "Update required". Lagging causes no error at run time, only more placeholders; the exception is a new value in a value column of a query's result, which an older package may draw wrongly (the same §7), so upgrade the package before a page uses one.
  - The package newer than the service: a newer package only knows more, and shows an older service's output as usual.
- **Data shapes are only added to**: the shapes of Specs, evaluation results and records only grow between minor versions, in 0.x too; an incompatible change to the Spec raises the version by the rules of `spec_version` ([`../12-artifacts/01-spec-format.md`](../12-artifacts/01-spec-format.md) §7), and the package then knows both the old and the new; an incompatible change to the shapes of evaluation results and records follows the operation contract's rules, with a decision record first.
- **Editing does not cross versions**: the layout editor is available only when the package and the service have the same minor version; otherwise it is read-only and asks for an upgrade. In server mode the host page reads the service's version from the `version` of `GET /ready` and hands it to the components ([`../05-surfaces.md`](../05-surfaces.md) section 13); the viewer's own pages read it from the `version` of their web session instead (`WebSession`, [`02-sessions.md`](02-sessions.md) §5). `/ready` carries no cross-origin response headers: the host page reads it from its own server side, or in a browser through an alias host that serves only the token API: an alias host answers `/ready` too ([`01-origins.md`](01-origins.md) §1). During a rolling upgrade the processes may have different versions: a patch that reaches an older process is at worst refused (`validation_failed`, or `unavailable` (`outdated`)), never applied wrongly.
- **The components' properties and events** may change with a minor version of the fixed group before 1.0, as the changeset says, and a host meets the change when it compiles against the upgrade; from 1.0 they follow semantic versioning. A host page upgrades the package before the service or with it.
- The forms of the viewer's pages and links (`/artifacts/{id}`) and of the addresses of the in-person confirmation pages are interfaces host pages depend on too; a change to them is likewise written in the changeset.
