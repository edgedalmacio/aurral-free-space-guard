# Free Space Guard for Aurral

[![Aurral latest](https://github.com/edgedalmacio/aurral-free-space-guard/actions/workflows/aurral-latest.yml/badge.svg)](https://github.com/edgedalmacio/aurral-free-space-guard/actions/workflows/aurral-latest.yml)
[![Aurral nightly](https://github.com/edgedalmacio/aurral-free-space-guard/actions/workflows/aurral-nightly.yml/badge.svg)](https://github.com/edgedalmacio/aurral-free-space-guard/actions/workflows/aurral-nightly.yml)
[![Release](https://img.shields.io/github/v/release/edgedalmacio/aurral-free-space-guard)](https://github.com/edgedalmacio/aurral-free-space-guard/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/edgedalmacio/aurral-free-space-guard/total)](https://github.com/edgedalmacio/aurral-free-space-guard/releases)

Pauses [Aurral](https://github.com/lklynet/aurral)'s download queue when the disk holding your Library runs low on free space, and resumes it when there is room again. It works like **Minimum Free Space** in [Radarr](https://github.com/Radarr/Radarr) and [Sonarr](https://github.com/Sonarr/Sonarr), and uses the same unit, so you can copy the same number.

## Install

1. In Aurral, open **Settings > Plugins > Install from link** and paste this repository's URL.
2. Set **Minimum free space (MB)**, then select **Test** to see how much space Aurral can see.
3. Turn the plugin on. Leave **Admin access** on: Aurral only lets admins pause the queue.

## How it works

- It checks when a download is queued, after each download finishes, and every 15 minutes. The timer also resumes downloads after you free up space.
- Below the minimum, it pauses the whole queue, including playlists and Flows. Requests wait; they are not lost.
- It resumes only a pause it made itself. If you paused the queue, it stays paused.
- **Extra space before resuming** stops the queue from switching on and off near the limit.

## Good to know

- Aurral has no check *before* queueing, and Aurral 3.5.2 doesn't tell plugins about songs people request from the Library or add to playlists. The first song after space runs low can still download; the queue pauses when it finishes.
- If you resume the queue by hand while space is still low, the next check pauses it again. Lower the minimum or turn the plugin off instead.
- If you turn off or remove the plugin while it has the queue paused, resume downloads yourself in Aurral's Activity.
- It measures free space on the disk, not the size of your Library. It never deletes anything.

Pausing and resuming are tested in a real Aurral every day, on its latest release and its nightly build. Aurral's plugin API is in beta and can change.

## Development

`npm test` needs Node 26, the version Aurral uses, and has no dependencies. `node compat/run.mjs` tries the plugin in a real, temporary Aurral and needs Docker.

To release, raise `version` in `manifest.json` and `package.json` and push to `main`. GitHub tests it and publishes the zip that Aurral installs.

This is a separate project, not affiliated with Aurral, Radarr or Sonarr.

MIT license.
