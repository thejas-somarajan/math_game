import { spawn } from "node:child_process";
const env = {
  ...process.env,
  FIREBASE_PROJECT_ID: "demo-sky-numeracy",
  FIREBASE_DATABASE_URL: "https://demo-sky-numeracy.firebaseio.com",
  FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099",
  FIREBASE_DATABASE_EMULATOR_HOST: "127.0.0.1:9000",
};
const children = [];
let stopped = false;
function stop() {
  if (stopped) return;
  stopped = true;
  children.forEach((p) => p.kill("SIGINT"));
}
function run(command, args) {
  const child = spawn(command, args, { stdio: "inherit", env });
  children.push(child);
  child.on("error", (e) => {
    console.error(e.message);
    stop();
    process.exitCode = 1;
  });
  return child;
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
console.log(
  "Sky Numeracy LOCAL DEMO — no live Tutor Assist data or credentials are used.",
);
const emulator = run("firebase", [
  "emulators:start",
  "--project",
  "demo-sky-numeracy",
  "--only",
  "auth,database",
]);
emulator.on("exit", () => stop());
let ready = false;
for (let i = 0; i < 180 && !stopped; i++) {
  try {
    const response = await fetch("http://127.0.0.1:4400/emulators");
    const services = await response.json();
    if (services.auth && services.database) {
      ready = true;
      break;
    }
  } catch {}
  await new Promise((resolve) => setTimeout(resolve, 500));
}
if (!ready) {
  console.error(
    "Demo emulators could not start. Check Firebase CLI, Java 21+ and ports 9000/9099/4400.",
  );
  stop();
  process.exitCode = 1;
} else {
  const seed = run(process.execPath, [
    "--import",
    "tsx",
    "scripts/seed-emulator.ts",
  ]);
  const code = await new Promise((resolve) => seed.on("exit", resolve));
  if (code !== 0 || stopped) {
    stop();
    process.exitCode = 1;
  } else {
    const server = run(process.execPath, [
      "--import",
      "tsx",
      "scripts/serve.mjs",
      "--open",
    ]);
    server.on("exit", () => stop());
  }
}
