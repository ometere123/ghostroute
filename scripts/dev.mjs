// Runs the API (tsx watch) and the Vite dev server together. Ctrl+C stops both.
// The API loads the repo-root .env.local itself. No extra dependency needed.
import { spawn, spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const tasks = [
  ["api", ["run", "dev", "-w", "@ghostroute/api"]],
  ["web", ["run", "dev", "-w", "@ghostroute/web"]],
];

const children = tasks.map(([name, args]) => {
  const child = spawn(npm, args, { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
  child.on("exit", (code) => {
    if (!stopping) {
      console.error(`[dev] ${name} exited (${code ?? "signal"}); stopping the other process.`);
      stop(code ?? 1);
    }
  });
  return child;
});

let stopping = false;
function stop(code = 0) {
  stopping = true;
  for (const c of children) {
    if (c.pid === undefined || c.exitCode !== null) continue;
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(c.pid), "/t", "/f"]);
    else c.kill("SIGTERM");
  }
  process.exit(code);
}
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
