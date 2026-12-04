// Production-style start: the API serves the built web app (apps/web/dist) from the same origin.
// Core is shared as TypeScript source, so the API runs through tsx (already an api dependency).
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const webDist = process.env.WEB_DIST_DIR ?? resolve(root, "apps", "web", "dist");
if (!existsSync(resolve(webDist, "index.html"))) {
  console.warn(`[start] ${webDist}/index.html not found. Run "npm run build" first to serve the web app.`);
}
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const child = spawn(npm, ["run", "start", "-w", "@ghostroute/api"], {
  cwd: root,
  stdio: "inherit",
  shell: process.platform === "win32",
  env: { ...process.env, WEB_DIST_DIR: webDist },
});
child.on("exit", (code) => process.exit(code ?? 0));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
