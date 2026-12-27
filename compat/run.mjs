// Runs the plugin in a real, temporary Aurral, using only Aurral's public API.
//   node compat/run.mjs [image]     (needs Docker, or CONTAINER_ENGINE=podman)
// Aurral has no way to run a plugin's timer early, so this moves the time in the temporary database.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const IMAGE = process.argv[2] ?? "ghcr.io/lklynet/aurral:latest";
const ENGINE = process.env.CONTAINER_ENGINE ?? "docker";
const PORT = process.env.PORT ?? "3977";
const NAME = `aurral-compat-${process.pid}`;
const AURRAL = `http://127.0.0.1:${PORT}/api`;
const LOGIN = { username: "tester", password: "Temporary-Pass-4821" };
const ID = "free-space-guard";
const repo = fileURLToPath(new URL("..", import.meta.url));
const engine = (...args) => execFileSync(ENGINE, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let token;
async function call(method, path, body) {
  const response = await fetch(AURRAL + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    ...(body && { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

async function until(what, check, seconds = 30) {
  const end = Date.now() + seconds * 1000;
  let last;
  while (Date.now() < end) {
    try {
      if (await check()) return;
    } catch (error) {
      last = error;
    }
    await wait(500);
  }
  throw new Error(`Timed out waiting for ${what}${last ? `: ${last.message}` : ""}`);
}

const queue = "/playlists/worker/settings";
const isPaused = async () => (await call("GET", queue)).paused;
const setMinimum = (minFreeMb) => call("PUT", `/plugins/${ID}`, { enabled: true, settings: { minFreeMb } });
const HURRY = `
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync("/config/aurral.db");
  db.exec("PRAGMA busy_timeout = 5000");
  db.prepare("UPDATE plugins SET scheduled_at = NULL WHERE id = ?").run("${ID}");
  const { changes } = db.prepare("UPDATE job_schedules SET next_run_at = 0 WHERE name LIKE '%plugin-schedules%'").run();
  if (!changes) throw new Error("Aurral's plugin timer was not found. The test needs updating");
`;
/** Runs the timer and waits until Aurral has recorded the run. */
async function runTimer() {
  engine("exec", NAME, "node", "-e", HURRY);
  const read = `const { DatabaseSync } = require("node:sqlite");
    console.log(new DatabaseSync("/config/aurral.db").prepare("SELECT scheduled_at AS at FROM plugins WHERE id = ?").get("${ID}").at ?? "")`;
  await until("the plugin's timer to run", () => engine("exec", NAME, "node", "-e", read).trim(), 40);
}

let failed = false;
try {
  engine("create", "--name", NAME, "--network", "host", "-e", `PORT=${PORT}`, "-e", "LIBRARY_FOLDER=/music", IMAGE);
  engine("start", NAME);
  await until("Aurral to start", () => call("GET", "/health/live"), 60);
  console.log("Aurral", (await call("GET", "/health")).appVersion);
  engine("exec", NAME, "mkdir", "-p", "/music", `/config/plugins/${ID}`);
  for (const file of ["manifest.json", "index.js"]) engine("cp", `${repo}/${file}`, `${NAME}:/config/plugins/${ID}/`);
  engine("exec", NAME, "chmod", "-R", "a+rwX", "/music", "/config/plugins");
  engine("restart", NAME); // Aurral finds plugin folders when it starts.
  await until("Aurral to restart", () => call("GET", "/health/live"), 60);
  await call("POST", "/onboarding/complete", { authUser: LOGIN.username, authPassword: LOGIN.password, downloadFolderPath: "/music" });
  token = (await call("POST", "/auth/login", LOGIN)).token;

  await setMinimum(1);
  assert.match(JSON.stringify(await call("POST", `/plugins/${ID}/test`)), /MB free/);
  assert.equal(await isPaused(), false, "the queue was paused before the test began");
  await runTimer();
  await wait(3000);
  assert.equal(await isPaused(), false, "it paused with plenty of space");
  console.log("ok  leaves downloads running when there is space");

  await setMinimum(999_999_999);
  await runTimer();
  await until("the queue to pause", isPaused);
  console.log("ok  pauses when space is low");

  await setMinimum(1);
  await runTimer();
  await until("the queue to resume", async () => !(await isPaused()));
  console.log("ok  resumes when there is space again");

  await call("PUT", queue, { paused: true });
  await runTimer();
  await wait(4000);
  assert.equal(await isPaused(), true, "it resumed a queue that a person paused");
  console.log("ok  leaves a pause made by a person alone");
} catch (error) {
  failed = true;
  console.error(`FAILED with ${IMAGE}:`, error.message);
  try {
    console.error(execFileSync("sh", ["-c", `${ENGINE} logs --tail 40 ${NAME} 2>&1`], { encoding: "utf8" }));
  } catch {}
} finally {
  try { engine("rm", "-f", "-v", NAME); } catch {}
}
process.exit(failed ? 1 : 0);
