// Runs a script and watches it from outside: `node watch.mjs <script> [args]`. The script prints `STEP <what>` lines; where one
// takes LIMIT s, this says which, where the script is, and what it spends its time on; at four times that it ends it.
import { spawn } from "node:child_process";
import { statfsSync } from "node:fs";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
const mb = (n) => Math.round(n / 1048576);
export const memory = () => { const m = process.memoryUsage(), f = statfsSync(process.env.TMPDIR ?? "/tmp"); return `rss ${mb(m.rss)} heap ${mb(m.heapUsed)} external ${mb(m.external)} buffers ${mb(m.arrayBuffers)} MB, disk free ${mb(f.bavail * f.bsize)} MB`; };
export const step = (text) => { if (process.env.PROGRESS) console.log(`STEP ${text}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const LIMIT = Number(process.env.LIMIT ?? 60) * 1000;
  const child = spawn(process.execPath, ["--no-wasm-code-gc", "--inspect=127.0.0.1:0", ...process.argv.slice(2)], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PROGRESS: "1" } });
  let url, text = "start", at = Date.now(), told = 0;
  createInterface({ input: child.stdout }).on("line", (l) => { if (l.startsWith("STEP ")) { if (told === at) console.log(`WENT ON after ${Math.round((Date.now() - at) / 1000)} s: ${text}`); text = l.slice(5); at = Date.now(); } else console.log(l); });
  createInterface({ input: child.stderr }).on("line", (l) => { const m = /ws:\/\/\S+/.exec(l); if (m) url ??= m[0]; else if (!/inspector/.test(l)) console.log(l); });
  const look = async () => {
    const ws = new WebSocket(url); await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error("no connection")); });
    const open = new Map(); let id = 0, paused; ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) open.get(m.id)?.(m.result ?? m.error); else if (m.method === "Debugger.paused") paused?.(m.params.callFrames); };
    const post = (method) => Promise.race([new Promise((r) => { open.set(++id, r); ws.send(JSON.stringify({ id, method })); }), wait(10000).then(() => { throw new Error(`${method}: no answer for 10 s`); })]);
    const url_ = new Map(); try { await post("Profiler.enable"); await post("Profiler.start"); await post("Debugger.enable");
      for (let i = 1; i <= 3; i++) { const p = new Promise((r) => { paused = r; }); await post("Debugger.pause"); const f = await Promise.race([p, wait(5000).then(() => null)]);
        if (f) { console.log(`  STACK ${i}: ${f.slice(0, 16).map((x) => `${x.functionName || "(anonymous)"}@${x.url.split("/").slice(-2).join("/")}:${x.location.lineNumber + 1}`).join(" < ")}`); await post("Debugger.resume"); } else console.log(`  STACK ${i}: no script runs for 5 s: it waits`); await wait(2000); }
      await post("Debugger.disable"); await wait(5000); const { profile: q } = await post("Profiler.stop"), by = new Map(), node = new Map(q.nodes.map((n) => [n.id, n])); let all = 0;
      q.samples.forEach((s, i) => { const n = node.get(s).callFrame, k = `${n.functionName || "(anonymous)"}@${n.url.split("/").at(-1)}:${n.lineNumber + 1}`; by.set(k, (by.get(k) ?? 0) + q.timeDeltas[i]); all += q.timeDeltas[i]; });
      console.log(`  CPU: ${[...by].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => `${k} ${Math.round((100 * v) / all)} %`).join(", ")}`);
    } catch (e) { console.log(`  not read: ${e.message}`); } ws.close(); };
  let busy = false;
  const timer = setInterval(async () => { const for_ = Date.now() - at; if (busy || for_ < LIMIT) return;
    if (told !== at) { told = at; busy = true; console.log(`SLOW ${Math.round(for_ / 1000)} s: ${text}`); await look().catch((e) => console.log(`  not read: ${e.message}`)); busy = false; }
    else if (for_ > 4 * LIMIT) { console.log(`STUCK, ended after ${Math.round(for_ / 1000)} s: ${text}`); child.kill("SIGKILL"); } }, 1000);
  child.on("close", (code, signal) => { clearInterval(timer); console.log(`ENDED ${code ?? signal}`); process.exit(code ?? 1); });
}
