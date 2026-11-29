import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
const args = existsSync(".env.local") ? ["--env-file=.env.local"] : [];
const children = [
  spawn(
    process.execPath,
    [...args, "--watch", "--import", "tsx", "scripts/dev-api.ts"],
    { stdio: "inherit" },
  ),
  spawn(
    process.execPath,
    ["node_modules/vite/bin/vite.js", "--host", "0.0.0.0", "--port", "4173"],
    { stdio: "inherit" },
  ),
];
let stopped = false;
const stop = () => {
  if (stopped) return;
  stopped = true;
  children.forEach((p) => p.kill());
};
children.forEach((p) =>
  p.on("exit", (code) => {
    stop();
    process.exitCode = code || 0;
  }),
);
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
