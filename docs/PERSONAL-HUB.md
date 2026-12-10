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
Home uses a bounded initial detail pool for broad recommendation and language rows, with incremental follow-up pages on scroll. Time-sensitive rows retain full discovery. Optional compact Home moves nonpreferred languages, additional anime and gems to Discover. Gameshow can be pinned; its classification depends on real genre/keyword metadata. Live channels are only present if explicitly configured. The frontend does not request catalog previews until that page is opened.

## Validation
Run npm ci and npm run check. Test cold and warm Home separately, with a profile containing history; compare p50/p95 Server-Timing catalog durations, time to first posters, errors, SQLite size and memory. Compare at least 20 titles across movie, series, anime, Asian regions and authorized live channels; include no-results and timeout cases. The current changes do not establish a measured speedup on Botkeep. Do not remove the existing addon or deploy to production until the comparison passes.

## Version 0.6.0: deep Home performance
- Materialized Home: store the ranked first-page cursor and next source page in SQLite under a per-user/profile-version key. Restore after restart. No database migration; use the existing persistent ExternalCache table (200 snapshot cap).
- Stale-while-revalidate: 20-minute broad row freshness, 10-minute recent/airing, 30-minute trending; maximum stale grace 24 hours for broad rows and 2 hours/same Vietnam date for time-sensitive rows. One staged refresh at a time; keep the old pagination cursor until a subsequent first-page request outside a two-minute scroll window. Candidate and detail caches have their own upstream TTL; a stale snapshot is not a guarantee of live availability. Never persist stream URLs.
- Priority scheduler: interactive detail/search/scroll > Home > background; TMDB stays at four concurrent requests, TVDB three, at most one background request per provider. Queue limits and wait deadlines, promotion for joined work. HTTP timeout starts at 8s, learns by TMDB endpoint class, clamped 2.5–10s. The stream bridge learns by movie/series within 80–100% of STREAM_TIMEOUT_MS; AIOStreams still owns per-addon timeout and sorting.
- HOME_WARM defaults true in live deployments. New or changed active profiles can warm their first shelf early, coalesced across request bursts. Every 30s process at most one catalog for up to four recently active profiles; configured owner stays eligible after restart. Prefetch at most two Cinemeta metadata records per recommended row; no stream searches or video proxy. Disable with HOME_WARM=false.
- Diversity moves previously visible duplicates down within the first page, never deletes them or changes trending/airing order. It is best-effort based on observed/warmed preceding rows, not a globally coordinated client transaction.
- Incremental reuse: cache title feature sets and pairwise similarities, plus profile seed metadata. User mutations still invalidate the personalized ordering via profile.version; never reuse an outdated ranking.
- Performance page: authenticated GET /api/performance (owner only if HUB_PROFILE_ID set) exposes bounded, process-local counters and rolling p50/p95, queue state, timeout budgets, memory and cumulative CPU. No raw request URLs or profile tokens. Reload after deployment and verify GET /health reports version 0.6.0 and build personal-hub-home-v1. Metrics reset at restart.
- Botkeep deployment is manual unless a separate deployment integration exists. Backup SQLite, GitHub sync main with Merge files, npm run build && npm start, then reinstall the same profile manifest in Stremio. First use without snapshots still needs upstream calls. Benchmark on the actual host; no promised latency before measurement.

### Discover scrolling
Live deployments with HOME_WARM enabled now return a useful partial page when enough eligible items are ready (8+), a scroll can consume a partial buffer while a load is in flight, or some are ready after 1.2 seconds of processing. They do not report an empty page unless exhausted. The actual number returned determines the next skip; repeated offsets retain their original length within the cursor. A single low-priority lookahead waits 150ms, then fills up to one next visible page using at most two source batches; subsequent explicit catalog/filter/search/scroll activity supersedes the queued focus. No lookahead fan-out on initial parallel Home rows. It shares the same cursor/in-flight work and promotes queued work if the user catches up. Still needs upstream on a cold or sparse catalog; measure separately. Existing Stremio clients determine when to send their next request.

Dành cho bạn hydrates eight candidates first and twelve per continuation slice. Other sliced Discover pools hydrate at most twenty IDs per slice. The source page and intra-page offset advance independently; a partial slice does not discard the rest of its TMDB result pool. Trending and time-sensitive rows retain their complete ordering batches.

Unfiltered first-page Home and Discover requests look identical to the addon protocol; only one speculative lookahead is allowed per 20 seconds for such requests, while explicit scroll/filter/search can replace pending focus. This ranking update rebuilds derived Home and candidate snapshots on first use. Profile history stays in the existing SQLite tables.

### Ranking and repeatable evaluation

The recommended shelf reserves one leading title per discovery pool and fills remaining positions by reciprocal rank fusion. It combines quality and the existing content and community scores with signed genre evidence from explicit likes and dislikes. The reranker discounts repeated exposure to an interest so a comparable film from a secondary interest can surface. Source order is fingerprinted for resumable slices. If the source changes, the changed round is replayed and already delivered titles are excluded.

Run these commands from the repository root with Node 22 after installing dependencies.

```sh
npm run build
node scripts/evaluation/home.mjs
python3 scripts/evaluation/movielens.py /path/to/ml-latest-small.zip > /tmp/feed-eval.json
node scripts/evaluation/ranking.mjs /tmp/feed-eval.json
```

The Home benchmark uses 15 fresh service instances, a fixed 100 ms transport delay, in-memory snapshots and immediate scrolling until at least 30 distinct titles have arrived. It reports service latency and counts. Stremio image rendering and Botkeep disk or network latency require a device measurement.

The evaluator supports both MovieLens latest-small (September 2018) and MovieLens 1M. For each profile, the timestamp at the 80% boundary separates prior history from future ratings. Ties at the cutoff stay in the future group. Evaluation requires at least eight prior ratings, eight future ratings and both relevant (four stars or higher) and other future titles. Score each user's future rated candidates, then average binary NDCG@8 across users. Only genres and bounded history are replayed. Item quality, popularity and date are held constant. This isolates the ranking stage. To compare an older build on identical candidates, pass its compiled engine path as the final argument to `ranking.mjs`.

Research and data sources: [Reciprocal Rank Fusion](https://cormack.uwaterloo.ca/cormack/cormacksigir09-rrf.pdf), [intent-aware recommendation](https://cora.ucc.ie/items/b97b8fdd-7d52-44bd-a304-f1c931713c33), and [GroupLens MovieLens datasets](https://grouplens.org/datasets/movielens/).
