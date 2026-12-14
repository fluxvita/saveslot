// The placeholder page: the session, the Artifacts, and one Artifact's raw answer. The Artifact
// pages and the block renderer replace it. Every piece of user content is shown as plain text
// (docs/spec/13-web-viewer/01-origins.md §4): React escapes what it renders, and nothing here sets
// HTML.

import type { ArtifactGetResult, ArtifactSummary } from "@fluxvita/saveslot-contract";
import { useEffect, useState } from "react";
import { type WebClient, WebError } from "./client.ts";
import type { WebSession } from "./session.ts";

type State =
  | { readonly kind: "loading" }
  | { readonly kind: "signed_out"; readonly login: string | undefined }
  | { readonly kind: "failed"; readonly error: string }
  | { readonly kind: "ready"; readonly session: WebSession; readonly artifacts: ArtifactSummary[] };

/** The one-time code in the address's fragment (local mode, 03-local-access §2), taken out once. */
function takeCode(): string | undefined {
  const m = /(?:^|&)code=([^&]+)/.exec(window.location.hash.slice(1));
  if (m?.[1] === undefined) return undefined;
  history.replaceState(null, "", window.location.pathname + window.location.search);
  return decodeURIComponent(m[1]);
}

export function App({ client }: { readonly client: WebClient }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [opened, setOpened] = useState<ArtifactGetResult | undefined>(undefined);

  useEffect(() => {
    const code = takeCode();
    (async () => {
      try {
        // A code is redeemed once and never retried: a second redemption voids the first.
        const session = code !== undefined ? await client.redeem(code) : await client.readSession();
        const list = await client.listArtifacts();
        setState({ kind: "ready", session, artifacts: list.artifacts });
      } catch (e) {
        if (e instanceof WebError && e.status === 401)
          setState({ kind: "signed_out", login: e.login });
        else setState({ kind: "failed", error: e instanceof WebError ? e.code : String(e) });
      }
    })();
  }, [client]);

  if (state.kind === "loading") return <p>Loading…</p>;
  if (state.kind === "failed") return <p>Something went wrong: {state.error}</p>;
  if (state.kind === "signed_out")
    return state.login !== undefined ? (
      <p>
        You are signed out. <a href={state.login}>Sign in</a>
      </p>
    ) : (
      <p>
        You are signed out. Run <code>saveslot open</code> to open the viewer again.
      </p>
    );

  return (
    <main>
      <h1>saveslot</h1>
      <p>
        Signed in as {state.session.user.name} ({state.session.mode} mode)
      </p>
      <h2>Artifacts</h2>
      {state.artifacts.length === 0 ? (
        <p>No Artifacts yet.</p>
      ) : (
        <ul>
          {state.artifacts.map((a) => (
            <li key={a.id}>
              <button
                type="button"
                className="link"
                onClick={async () => setOpened(await client.getArtifact(a.id, { evaluate: true }))}
              >
                {a.title}
              </button>{" "}
              ({a.health})
            </li>
          ))}
        </ul>
      )}
      {opened !== undefined && (
        <section>
          <h2>{opened.artifact.title}</h2>
          <pre>{JSON.stringify(opened, null, 2)}</pre>
        </section>
      )}
    </main>
  );
}
