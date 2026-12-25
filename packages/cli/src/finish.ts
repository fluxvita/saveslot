// The end of connecting a host the CLI can write for (06-cli §3.4 «Finishing a connection», §3.5):
// the `## saveslot` section in the host's user-level instruction file and saveslot's skill in its
// skill directory, each shown in full before it is written, in the one consent of connecting.
// `connect`, `setup`, `snippet --write` and `skill install` all go through here.
//
// A write that cannot be done does not fail the connection: the outcome says so, and the connecting
// message (which has the agent store the text itself) is printed as before.

import {
  applyHostFile,
  codexHomeIgnored,
  type HostFilePlan,
  hostFilePath,
  isWritableHost,
  planHostFile,
  type WritableHost,
} from "./host-file.ts";
import { type Line, t, untrusted, words } from "./render/text.ts";
import {
  applyInstall,
  type InstallPlan,
  planInstall,
  SkillChanged,
  type SkillState,
  skillTarget,
} from "./skill.ts";
import { type Static, TEXTS } from "./texts.ts";

type Env = Readonly<Record<string, string | undefined>>;

/** The skill in this installation: its directory in the package, and saveslot's version. */
export interface SkillSource {
  readonly dir: string;
  readonly version: string;
}

/** What finishing would write for one host: the section, the skill, or either left out. */
export interface FinishPlan {
  readonly host: WritableHost;
  /** The section's lines, as shown. */
  readonly text: readonly Static[];
  readonly file?: HostFilePlan;
  readonly skill?: InstallPlan;
  /** A relative `CODEX_HOME`, ignored: said with what is shown and what was done. */
  readonly note?: Static;
}

/** What is said for a host when a relative `CODEX_HOME` is ignored (Codex's home is `~/.codex`). */
export function codexHomeNote(host: string, env: Env): Static | undefined {
  const v = host === "codex" ? codexHomeIgnored(env) : undefined;
  return v !== undefined ? TEXTS.codexHomeIgnored(v) : undefined;
}

/**
 * What finishing a host would do; undefined for a host the CLI cannot write for, or with no home
 * to find its files by. `text` is the `## saveslot` section's lines.
 */
export async function planFinish(
  host: string,
  env: Env,
  home: string,
  text: readonly Static[],
  skill: SkillSource | undefined,
  o: { readonly file?: boolean; readonly skill?: boolean } = {},
): Promise<FinishPlan | undefined> {
  if (!isWritableHost(host)) return undefined;
  const path = o.file === false ? undefined : hostFilePath(host, env);
  const dir = o.skill === false || skill === undefined ? undefined : skillTarget(host, env);
  if (path === undefined && dir === undefined) return undefined;
  const note = codexHomeNote(host, env);
  return {
    host,
    text,
    ...(note !== undefined ? { note } : {}),
    ...(path !== undefined ? { file: await planHostFile(home, path, text.join("\n")) } : {}),
    ...(dir !== undefined && skill !== undefined
      ? { skill: await planInstall(dir, skill.dir, skill.version) }
      : {}),
  };
}

/** Whether there is anything to agree to: a section to write, or a skill to install or update. */
export const finishAsks = (p: FinishPlan | undefined): boolean =>
  p !== undefined &&
  (p.file?.kind === "write" || p.skill?.kind === "install" || p.skill?.kind === "update");

const indent = (text: string): Line[] => text.split("\n").map((l) => t`    ${untrusted(l)}`);

/** The consent's lines for one host: where each thing goes, and all of what goes there. */
export function finishShown(p: FinishPlan): Line[] {
  const out: Line[] = p.note !== undefined ? [t`  ${words(p.note)}`] : [];
  const f = p.file;
  if (f?.kind === "write") {
    out.push(
      t`  ${words(f.create ? TEXTS.finishCreate : TEXTS.finishWrite)} ${untrusted(f.path)}:`,
    );
    out.push(...p.text.map((l) => t`    ${words(l)}`));
    if (f.replaces !== undefined) {
      if (f.replaces.own) {
        out.push(t`  ${words(TEXTS.finishReplacesOwn)}`);
        out.push(...indent(f.replaces.text));
      } else out.push(t`  ${words(TEXTS.finishReplacesMine)}`);
    }
  }
  const s = p.skill;
  if (s?.kind === "install" || s?.kind === "update") {
    out.push(
      s.kind === "install"
        ? t`  ${words(TEXTS.skillWillInstall)} ${untrusted(s.dir)}:`
        : t`  ${words(TEXTS.skillWillUpdate)} ${untrusted(s.dir)} (${words(TEXTS.skillFrom)} ${untrusted(s.from ?? "")}):`,
    );
    for (const name of s.files.keys()) out.push(t`    ${untrusted(name)}`);
  }
  return out;
}

/** Why a skill directory is left as it is, said for the host (and official skill) it belongs to. */
export const skillRefusal = (why: SkillState["kind"], host: string, id?: string): Static =>
  why === "link"
    ? TEXTS.skillIsLink
    : why === "edited"
      ? TEXTS.skillEdited(host, id)
      : why === "foreign"
        ? TEXTS.skillForeign
        : TEXTS.skillNotDir;

const reasonOf = (e: unknown): string => {
  const x = e as NodeJS.ErrnoException;
  return x.code ?? x.message;
};

/**
 * Does what was agreed to, and says what became of each part. `placed`: the section is in the file
 * now (written, or there already); when it is not, the caller prints the connecting message.
 */
export async function applyFinish(
  home: string,
  p: FinishPlan,
  skill: SkillSource | undefined,
): Promise<{ readonly lines: Line[]; readonly placed: boolean; readonly failed: boolean }> {
  const lines: Line[] = p.note !== undefined ? [[words(p.note)]] : [];
  let placed = false;
  let failed = false;
  const f = p.file;
  if (f?.kind === "same") {
    placed = true;
    lines.push(t`${words(TEXTS.finishSame)} ${untrusted(f.path)}`);
  } else if (f?.kind === "write") {
    const done = await applyHostFile(home, f);
    if (done.ok) {
      placed = true;
      lines.push(t`${words(TEXTS.finishWrote)} ${untrusted(f.path)}`);
    } else {
      failed = true;
      lines.push(
        t`${words(TEXTS.finishWriteFailed)} ${untrusted(f.path)} (${untrusted(done.reason)}): ${words(TEXTS.finishUseMessage)}`,
      );
    }
  } else if (f?.kind === "unusable") {
    failed = true;
    lines.push(
      t`${words(TEXTS.finishWriteFailed)} ${untrusted(f.path)} (${untrusted(f.reason)}): ${words(TEXTS.finishUseMessage)}`,
    );
  }
  const s = p.skill;
  if (s?.kind === "same") lines.push(t`${words(TEXTS.skillSame)} ${untrusted(s.dir)}`);
  else if (s?.kind === "refused") {
    lines.push(t`${untrusted(s.dir)}: ${words(skillRefusal(s.why, p.host))}`);
  } else if ((s?.kind === "install" || s?.kind === "update") && skill !== undefined) {
    try {
      await applyInstall(s, skill.version);
      lines.push(
        t`${words(s.kind === "install" ? TEXTS.skillInstalled : TEXTS.skillUpdated)} ${untrusted(s.dir)}`,
      );
    } catch (e) {
      failed = true;
      lines.push(
        e instanceof SkillChanged
          ? t`${untrusted(s.dir)}: ${words(skillRefusal(e.why, p.host))}`
          : t`${words(TEXTS.skillFailed)} ${untrusted(s.dir)} (${untrusted(reasonOf(e))})`,
      );
    }
  }
  return { lines, placed, failed };
}

/** What is said when the person did not agree, or could not be asked: nothing was written. */
export function finishNotDone(p: FinishPlan, why: Static): Line[] {
  const lines: Line[] = [...(p.note !== undefined ? [[words(p.note)]] : []), [words(why)]];
  // A section there already, or a skill there already, is said all the same.
  if (p.file?.kind === "same") lines.push(t`${words(TEXTS.finishSame)} ${untrusted(p.file.path)}`);
  return lines;
}
