import { readFile, rm, statfs, writeFile } from "node:fs/promises";
import path from "node:path";

const MB = 1024 * 1024; // Radarr and Sonarr count megabytes the same way.
const DEFAULT_MARGIN_MB = 1024;

function readNumber(value, label, { fallback, min }) {
  const empty = value === undefined || value === null || value === "";
  if (empty && fallback !== undefined) return fallback;
  const number = Number(value);
  if (empty || !Number.isFinite(number) || number < min) {
    throw new Error(`${label} must be a number of at least ${min}`);
  }
  return number;
}

function readLimits(settings) {
  const min = readNumber(settings?.minFreeMb, "Minimum free space", { min: 1 });
  const margin = readNumber(settings?.resumeMarginMb, "Extra space before resuming", {
    fallback: DEFAULT_MARGIN_MB,
    min: 0,
  });
  return { min, resumeAt: min + margin };
}

async function readFreeMb(folder) {
  const stats = await statfs(folder);
  return Math.floor((stats.bavail * stats.bsize) / MB);
}

async function callQueue(api, body) {
  const response = await fetch(`${api.url.replace(/\/+$/, "")}/playlists/worker/settings`, {
    method: body ? "PUT" : "GET",
    headers: { "X-Api-Key": api.key, ...(body && { "Content-Type": "application/json" }) },
    ...(body && { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) throw new Error(`Aurral answered ${response.status} for the download queue`);
  return response.json();
}

// The marker file means "this plugin paused the queue". Without it, a paused
// queue was paused by a person, and only a person should resume it.
const markerPath = (dataFolder) => path.join(dataFolder, "paused-by-plugin.json");

async function hasMarker(dataFolder) {
  try {
    await readFile(markerPath(dataFolder));
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

async function check({ settings, libraryFolder, dataFolder, api }) {
  if (!api) throw new Error("Turn on Admin access for this plugin so it can pause downloads");
  const { min, resumeAt } = readLimits(settings);
  const free = await readFreeMb(libraryFolder);
  const { paused } = await callQueue(api);
  if (typeof paused !== "boolean") throw new Error("Aurral did not say if downloads are paused");

  if (free < min) {
    if (paused) return;
    // Written first: if pausing then fails, the next check still knows whose pause it is.
    await writeFile(markerPath(dataFolder), JSON.stringify({ at: new Date().toISOString() }));
    await callQueue(api, { paused: true });
    console.warn(`Paused downloads: ${free} MB free, minimum is ${min} MB`);
    return;
  }

  if (!(await hasMarker(dataFolder))) return;
  if (paused) {
    if (free < resumeAt) return;
    await callQueue(api, { paused: false });
    console.log(`Resumed downloads: ${free} MB free`);
  }
  await rm(markerPath(dataFolder), { force: true });
}

export default {
  async test({ settings, libraryFolder }) {
    const { min } = readLimits(settings);
    const free = await readFreeMb(libraryFolder);
    return {
      message:
        free < min
          ? `${free} MB free, ${min - free} MB below the minimum. Downloads will pause.`
          : `${free} MB free, ${free - min} MB above the minimum. Downloads can run.`,
    };
  },
  scheduled: check,
  events: { "download.queued": check, "download.finished": check },
};
