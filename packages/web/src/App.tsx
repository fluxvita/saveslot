// The placeholder page: the session, the Artifacts, and one Artifact's raw answer. The Artifact
// pages and the block renderer replace it. Every piece of user content is shown as plain text
// (docs/spec/13-web-viewer/01-origins.md §4): React escapes what it renders, and nothing here sets
// HTML.

import type { ArtifactGetResult } from "@fluxvita/saveslot-contract";
import { useEffect, useState } from "react";
import type { BootState } from "./boot.ts";
import type { WebClient } from "./client.ts";
import { beginSignIn } from "./signin.ts";

/** Step 1 of signing in (02-sessions §2.1): a new verifier kept, then the login entry. */
async function signIn(login: string): Promise<void> {
  window.location.assign(await beginSignIn(window.sessionStorage, login, window.location.pathname));
}

export function App({
  client,
  started,
}: {
  readonly client: WebClient;
  readonly started: Promise<BootState>;
}) {
  const [state, setState] = useState<BootState | undefined>(undefined);
  const [opened, setOpened] = useState<ArtifactGetResult | undefined>(undefined);

  useEffect(() => {
    let ignore = false;
    started.then(
      (s) => {
        if (!ignore) setState(s);
      },
      // `boot` does not reject; should it ever, the page says so rather than loading for good.
      (e: unknown) => {
        if (!ignore) setState({ kind: "failed", error: String(e) });
      },
    );
    return () => {
      ignore = true;
    };
  }, [started]);

  if (state === undefined) return <p>Loading…</p>;
  if (state.kind === "failed") return <p>Something went wrong: {state.error}</p>;
  if (state.kind === "signed_out") {
    const login = state.login;
    return (
      <main>
        {state.failed !== undefined && <p>Signing in did not work ({state.failed}).</p>}
        {login !== undefined ? (
          <p>
            You are signed out.{" "}
            <button type="button" className="link" onClick={() => void signIn(login)}>
              Sign in
            </button>
          </p>
        ) : (
          <p>
            You are signed out. Run <code>saveslot open</code> to open the viewer again.
          </p>
        )}
      </main>
    );
  }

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
