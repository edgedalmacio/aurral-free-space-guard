import assert from "node:assert/strict";
import { access, mkdtemp, readFile, rm, statfs } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import plugin from "../index.js";

const KEY = "test-key";
let folder, server, api, queue, writes, failPut, free;

const settings = (minFreeMb, resumeMarginMb = 0) => ({ minFreeMb, resumeMarginMb });
const run = (values, extra = {}) =>
  plugin.scheduled({ settings: values, libraryFolder: folder, dataFolder: folder, api, ...extra });
const marked = () => access(path.join(folder, "paused-by-plugin.json")).then(() => true, () => false);

beforeEach(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), "guard-"));
  const stats = await statfs(folder);
  free = Math.floor((stats.bavail * stats.bsize) / 1024 ** 2);
  queue = { paused: false };
  writes = [];
  failPut = false;
  server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const send = (code, value) => res.writeHead(code).end(JSON.stringify(value));
    if (req.headers["x-api-key"] !== KEY) return send(401, {});
    if (req.url !== "/api/playlists/worker/settings") return send(404, {});
    if (req.method === "GET") return send(200, { concurrency: 2, paused: queue.paused });
    if (failPut) return send(500, {});
    writes.push(JSON.parse(body));
    queue.paused = JSON.parse(body).paused;
    send(200, { success: true, settings: queue });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  api = { url: `http://127.0.0.1:${server.address().port}/api`, key: KEY };
});
afterEach(async () => {
  await new Promise((done) => server.close(done) && server.closeAllConnections());
  await rm(folder, { recursive: true, force: true });
});

const LOW = () => settings(free * 2 + 1000);
const OK = () => settings(1);

test("does nothing when there is enough space", async () => {
  await run(OK());
  assert.deepEqual(writes, []);
});
test("pauses once when space is low, changing nothing else", async () => {
  await run(LOW());
  await run(LOW());
  assert.deepEqual(writes, [{ paused: true }]);
  assert.equal(await marked(), true);
});
test("resumes its own pause when space returns", async () => {
  await run(LOW());
  await run(OK());
  assert.deepEqual(writes, [{ paused: true }, { paused: false }]);
  assert.equal(await marked(), false);
});
test("waits for the extra margin before resuming", async () => {
  await run(LOW());
  await run(settings(1, free * 2 + 1000));
  assert.equal(queue.paused, true);
  assert.equal(await marked(), true);
});
test("never resumes a queue that a person paused", async () => {
  queue.paused = true;
  await run(LOW());
  await run(OK());
  assert.deepEqual(writes, []);
  assert.equal(queue.paused, true);
});
test("forgets its pause after a person resumes", async () => {
  await run(LOW());
  queue.paused = false;
  await run(OK());
  queue.paused = true;
  await run(OK());
  assert.equal(queue.paused, true);
});
test("recovers when pausing fails", async () => {
  failPut = true;
  await assert.rejects(run(LOW()), /500/);
  failPut = false;
  await run(LOW());
  assert.equal(queue.paused, true);
  await run(OK());
  assert.equal(queue.paused, false);
});
for (const event of ["download.queued", "download.finished"]) {
  test(`checks on ${event}`, async () => {
    await plugin.events[event]({ settings: LOW(), libraryFolder: folder, dataFolder: folder, api });
    assert.equal(queue.paused, true);
  });
}
test("exports a function for every event in the manifest", async () => {
  const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url)));
  assert.deepEqual(Object.keys(plugin.events).sort(), manifest.events.sort());
});
test("explains missing access and bad settings", async () => {
  await assert.rejects(run(OK(), { api: undefined }), /Admin access/);
  for (const bad of ["", undefined, "abc", 0, -5]) await assert.rejects(run(settings(bad)), /Minimum free space/);
  assert.deepEqual(writes, []);
});
test("the Test button reports space without touching the queue", async () => {
  const input = { libraryFolder: folder };
  assert.match((await plugin.test({ ...input, settings: LOW() })).message, /will pause/);
  assert.match((await plugin.test({ ...input, settings: OK() })).message, /can run/);
  assert.deepEqual(writes, []);
});
