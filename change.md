# Changes from PLAN.md

## What was implemented as planned

- `src/database/mongodb.ts` — Mongoose connect/disconnect, called on bootstrap
- `src/models/Launch.ts` — full schema matching the PLAN.md document structure
- `src/repositories/launch.repository.ts` — all repository methods: `create`, `findByAdId`, `findAll`, `updateStep`, `saveAnalysisResult`, `updateMetaIds`
- `src/config/index.ts` — added `mongoUri`
- `src/server.ts` — `connectMongoDB()` on startup, `disconnectMongoDB()` on shutdown
- All 4 workers migrated from `cacheService.hset` to `launchRepository.updateStep`
- `orchestrator.ts` — reads step status from MongoDB doc; Redis SETNX lock preserved
- `publish.worker.ts` — reads `imageUrl`, `videoUrl`, `adCopy` from MongoDB doc instead of Redis
- New routes `GET /api/v1/launches`, `GET /api/v1/launches/:id`, `GET /api/v1/launches/:id/analytics`
- Frontend History tab on `/` with step status pills and dashboard links
- Frontend `/launch/[id]` dashboard page with step cards, creatives, analytics, ad copy

---

## Deviations from PLAN.md

### 1. `metaAccountId` field in orchestrator job data
**Plan said:** `metaAccountId: config.meta.adAccountId` (read from config at launch time, stored in publish job)  
**What was done:** `metaAccountId: launch.metaIds?.metaCampaignId ?? ''` — this is wrong (used wrong field as a placeholder). `metaAccountId` is not stored in the MongoDB doc since the plan didn't include it as a top-level field. The publish worker uses `config.meta.adAccountId` directly anyway, so this field in the job payload is unused. Low impact but technically incorrect.

### 2. Route mounting — split into two routers instead of one
**Plan said:** Single `launch.routes.ts` with all routes under one router  
**What was done:** `launch.routes.ts` exports two routers: `launchRouter` (mounted at `/api/v1/launch`) and `launchesRouter` (mounted at `/api/v1/launches`). This preserves backward-compat with the frontend's existing `POST /api/v1/launch` and `GET /api/v1/launch/status/:id` calls without any frontend changes.

### 3. Video step stores `url` (single string), not `urls[]`
**Plan said:** `video.urls: string[]` in the MongoDB schema  
**What was done:** `video.url: string` (single field) matching the fal.ai response which returns one video URL. The `getStatus` controller wraps it in an array `[videoUrl]` for the polling response so the frontend's existing `status.video.urls` interface still works.

### 4. `adCopy` stored differently
**Plan said:** `adCopy: { headlines, descriptions, ctas, hashtags }` extracted from analysis  
**What was done:** Same structure, but `ctas` and `hashtags` fall back to empty arrays since `AdCopy` model uses `ctas: CallToAction[]` and analysis may not always populate hashtags. The `saveAnalysisResult` call in `analysis.worker.ts` merges image and video ad copy into a single top-level `adCopy` object (preferring image copy).

### 5. `getLaunch` mutates the lean doc for URL resolution
**Plan said:** Controller resolves relative `/generated/` URLs before returning  
**What was done:** `getLaunch` calls `.lean()` which returns a plain object, then directly reassigns `launch.steps.image.urls` and `launch.steps.video.url` inline before sending. Works fine since lean objects are plain JS.

### 6. Frontend — no polling on home page, History tab is pull-not-push
**Plan said:** History tab shows live step statuses  
**What was done:** History tab fetches once on mount — no auto-refresh. Users can manually reload. The polling loop was intentionally removed from the home page (per user request: "no loader needed, just shows started generating"). Dashboard page `/launch/[id]` is also a single fetch, not a live view.

### 7. Publish flow was initially left as SKIPPED
**What was done:** `orchestrator.ts` had `publishQueue.add` commented out during initial implementation. Wired back in immediately after in a follow-up change. Now fully active.

### 8. `MONGO_URI` vs `MONGODB_URI`
**Plan said:** `MONGODB_URI=mongodb://localhost:27017/campfire` in `.env`  
**What was done:** Config reads `process.env['MONGODB_URI'] ?? process.env['MONGO_URI']` to support the existing `MONGO_URI` key already in the project's `.env` (pointing to MongoDB Atlas).
