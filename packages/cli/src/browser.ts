// Showing the user a page in their browser: the platform's opener, started with its arguments as
// given (`spawn`, no shell), so that `&`, `#` or a quote in the address is never read as shell
// syntax. Windows: `rundll32 url.dll,FileProtocolHandler <address>`, not `cmd /c start`, which
// goes through cmd's parser; it opens any scheme, so its callers give it http or https only.
// Detached; whether it could open the page is told, for the caller to say what to do instead.

import { spawn } from "node:child_process";

/** The program and arguments that open `url` on `platform`. */
export function opener(url: string, platform: NodeJS.Platform): [string, string[]] {
  return platform === "darwin"
    ? ["open", [url]]
    : platform === "win32"
      ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
      : ["xdg-open", [url]];
}

/** How long the opener is waited for: past it, it is taken to be showing the page. */
const OPENER_WAIT_MS = 5000;

/**
 * Opens `url` with the platform's opener. Resolves false when it could not be started or exited
 * with a non-zero code, true otherwise (an opener still running after a while is taken to be
 * showing the page). Never rejects.
 */
export function openWithPlatform(
  url: string,
  platform: NodeJS.Platform = process.platform,
): Promise<boolean> {
  const [cmd, args] = opener(url, platform);
  return runOpener(cmd, args);
}

/** Starts `cmd` with `args`, no shell: false when it could not start or exited non-zero. */
export function runOpener(
  cmd: string,
  args: readonly string[],
  waitMs = OPENER_WAIT_MS,
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    try {
      const child = spawn(cmd, [...args], { detached: true, stdio: "ignore", shell: false });
      const timer = setTimeout(() => {
        child.unref();
        resolve(true);
      }, waitMs);
      timer.unref();
      child.on("error", () => {
        clearTimeout(timer);
        resolve(false);
      });
      child.on("exit", (code) => {
        clearTimeout(timer);
        resolve(code === 0);
      });
    } catch {
      resolve(false);
    }
  });
}
