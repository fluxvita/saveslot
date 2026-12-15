// Showing the user a page in their browser: the platform's opener, started with its arguments as
// given (`spawn`, no shell), so that `&`, `#` or a quote in the address is never read as shell
// syntax. Windows: `rundll32 url.dll,FileProtocolHandler <address>`, not `cmd /c start`, which
// goes through cmd's parser. Detached; a failure is ignored, as the address can be opened by hand.

import { spawn } from "node:child_process";

/** The program and arguments that open `url` on `platform`. */
export function opener(url: string, platform: NodeJS.Platform): [string, string[]] {
  return platform === "darwin"
    ? ["open", [url]]
    : platform === "win32"
      ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
      : ["xdg-open", [url]];
}

/** Opens `url` with the platform's opener; failures ignored. */
export function openWithPlatform(url: string, platform: NodeJS.Platform = process.platform): void {
  const [cmd, args] = opener(url, platform);
  try {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore", shell: false });
    child.on("error", () => {});
    child.unref();
  } catch {
    // The address can be opened by hand as well.
  }
}
