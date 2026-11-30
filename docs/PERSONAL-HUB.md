# Personal Hub — deployment and performance

The feed and the stream engine are separate processes. Only the feed is installed in Stremio when the optional bridge is enabled. Existing profile tokens and SQLite data stay valid. Do not configure the feed itself as a stream source inside the same AIOStreams profile (recursive requests).

## Self-hosting
Use the upstream stable Docker Compose and HTTPS setup: https://aiostreams.org/getting-started/deployment/ . Store its BASE_URL and 64-character hex SECRET_KEY in private host settings. Require authentication on its configuration page. Do not commit either engine credentials or configured manifest URLs. If Botkeep cannot run multiple containers, deploy AIOStreams as a separate service (or VPS). Set these server-side environment variables on the feed:
- HUB_PROFILE_ID: your existing profile.id from the authenticated /api/profile response. Without this setting, the optional stream and live routes remain inaccessible to every profile.
- AIOSTREAMS_MANIFEST_URL: the configured engine installation URL ending in /manifest.json, not /configure.
- AIOSTREAMS_CONFIGURE_URL: HTTPS dashboard link (prefer the non-secret instance configuration page).
- STREAM_TIMEOUT_MS: 12000 default. Set the engine's total search budget shorter than this.
- LIVE_CHANNELS_JSON: optional JSON array with id, name, group (f1 or live), URL (HTTPS authorized direct playback) and optional poster. No invented live status, schedules or automatic third-party channel scraping.

The bridge is server-owned and available only to the explicitly configured owner profile. It returns upstream streams in their original order, with a 15-second successful response cache, single-flight, six concurrent upstream requests and short error cooldown. No media is proxied through the feed. The stream engine retains all actual services, filtering, sorting, source groups and formatting settings. The dashboard links to it rather than impersonating its settings API. Do not expose a shared bridge containing private upstream credentials to other users.

## Tuning for responsiveness
Start with a small source set that you have rights to access, measure independently and remove redundant sources. Use the engine's Dynamic strategy or conditional groups where appropriate, rather than waiting on every slow source. Start with 5–7 seconds per source and a total target around 8–10 seconds; validate against real availability. Preserve quality, correct title/episode, language and device compatibility ahead of raw size. Turn off unnecessary proxying. See https://aiostreams.org/configuration/options/ .
Home uses a bounded initial detail pool for broad recommendation and language rows, with full follow-up pages on scroll. Time-sensitive rows retain full discovery. Optional compact Home moves nonpreferred languages, additional anime and gems to Discover. Gameshow can be pinned; its classification depends on real genre/keyword metadata. Live channels are only present if explicitly configured. The frontend does not request catalog previews until that page is opened.

## Validation
Run npm ci and npm run check. Test cold and warm Home separately, with a profile containing history; compare p50/p95 Server-Timing catalog durations, time to first posters, errors, SQLite size and memory. Compare at least 20 titles across movie, series, anime, Asian regions and authorized live channels; include no-results and timeout cases. The current changes do not establish a measured speedup on Botkeep. Do not remove the existing addon or deploy to production until the comparison passes.
