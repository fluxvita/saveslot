# @fluxvita/saveslot-ui

The Artifact components of saveslot: the blocks, the parameter bar with the data's time and its refresh, the layout editor, and `ArtifactView`, which puts the bar and the blocks together. The web viewer renders Artifacts with them, and so can a deployer's console.

Their styles are in `@fluxvita/saveslot-ui/styles.css`: the theme's custom properties (`--ss-*`), the blocks', and the controls'.

They take contract data (an Artifact's Spec and its evaluation) as properties and emit events. They do not fetch, hold no credential, have no router, and read or write no storage; the host fetches with its own credentials over `/v1`.

## What they guarantee a host page

Held by tests in a real browser (`src/guarantees.browser.test.ts`) and a check of the sources (`src/no-html.test.ts`):

- User content (anything a Spec, an evaluation or a record holds) never becomes HTML. It is shown as text, or set through the DOM in one of these attributes only: `title`, `aria-label`, `value`, `placeholder`. It is never in `id`, `name`, `href`, `src`, `style` or any other attribute, and is never read as a link, Markdown or a URL.
- The components work under a content security policy with `script-src 'self'`, `style-src 'self'`, no `eval`, and Trusted Types required with no policy allowed, and cause no violation. Styles are set through the CSSOM only. There is no server-side rendering.
- They load only their own files, make no request, read or write no cookie, Web Storage or IndexedDB, send no message to another window, open no window and navigate nowhere.
- A `locale` they do not have gives English's texts, with no error.

The host keeps its side: it serves the page with such a policy, shows no data it gave the components through an HTML interface, and passes only contract data.

## Installing and versions

```sh
npm install @fluxvita/saveslot-ui react react-dom
```

React and react-dom (19.3.1 or later on the 19 line) are peer dependencies, at the version the host chooses; ECharts comes with the package, at the exact version its browser tests ran on, and is loaded only when a chart is drawn. ESM only. Import `@fluxvita/saveslot-ui/styles.css` once in the host page.

The package is released with saveslot, at saveslot's version. Install the version of the service the page talks to, or a newer one: what a newer service saves or returns shows as a placeholder in older components, and the rest renders. The layout editor edits only when the components and the service are the same minor version, and is read-only otherwise; give it the service's version (`serviceVersion`), as `GET /ready` gives it. The components' properties and events may change with saveslot's minor versions before 1.0, as the changelog says; from 1.0 they follow semantic versioning.
