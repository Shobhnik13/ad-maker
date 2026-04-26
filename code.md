# Ad Maker — Codebase Guide

## What This Is

A backend that takes a website URL, uses AI to understand the brand, generates ad creatives (image + video), and publishes them to Meta Ads. Single-user internal tool. No database — Redis is used for everything.

---

## Folder Structure

```
src/
├── server.ts              # Entry point — starts HTTP server + workers
├── app.ts                 # Express setup — middleware chain + routes
├── config/                # Environment config, logger, Redis connection
├── errors/                # Typed error classes (400, 404, 502, etc.)
├── middleware/             # Request ID, logging, rate limiting, validation
├── modules/               # Feature modules (analysis, ads, campaigns, metrics)
│   ├── analysis/          # Website analysis via Gemini
│   ├── ads/               # Ad generation + preview
│   ├── campaigns/         # Meta campaign publishing (commented out for now)
│   └── metrics/           # Meta Insights dashboard (commented out for now)
├── queues/                # BullMQ job queues + workers
│   ├── image.queue.ts     # Queue for image generation jobs
│   ├── video.queue.ts     # Queue for video generation jobs
│   ├── publish.queue.ts   # Queue for Meta publishing jobs
│   └── workers/           # Workers that actually process each job
├── services/              # External API integrations
│   ├── gemini/            # Google Gemini — website analysis + prompt writing
│   ├── openai/            # OpenAI gpt-image-2 — image generation
│   ├── fal/               # fal.ai — video generation (Seedance)
│   ├── meta/              # Facebook Ads API — campaign management
│   └── cache/             # Redis wrapper
├── types/                 # TypeScript types shared across the app
└── utils/                 # Tiny helpers (async wrapper, retry, crypto, URL validator)
```

---

## The Three Main Flows

### Flow 1 — Website Analysis

```
POST /api/v1/analysis { url }
        │
        ▼
  analysis.controller.ts
  └── analysis.service.ts
        └── urlValidator.ts         ← blocks localhost/private IPs
        └── gemini.service.ts
              └── analyzeWebsite()
                    ├── Gemini URL Context Tool fetches the live website
                    ├── Returns: brand, products, audience, USPs, keywords
                    └── generateAllAdCopies()
                          └── Single Gemini call → ad copy for all 3 formats
                              (SINGLE_IMAGE, VIDEO, CAROUSEL) at once
        └── cache.service.ts        ← stores analysis in Redis (7-day TTL)
        │
        ▼
  201 { analysisId, brand, products, adCopies, ... }
```

**Key file:** `src/services/gemini/gemini.service.ts`
- `analyzeWebsite()` uses Gemini's URL Context Tool — Gemini literally fetches and reads the website itself, not you
- `generateAllAdCopies()` was previously 3 separate API calls (one per format) — now it's 1 call that returns all 3, saving Gemini quota
- Has `withRetry()` that reads the `retryDelay` from Google's 429 error and waits exactly that long before retrying

---

### Flow 2 — Ad Generation (Async)

```
POST /api/v1/ads/generate { analysisId, formats }
        │
        ▼
  ads.controller.ts
  └── ads.service.ts
        ├── Pulls analysis from Redis
        ├── Builds brandContext (name, tone, colors, USPs, audience)
        ├── Pushes job to imageQueue  ─────────────────────────┐
        └── Pushes job to videoQueue  ──────────────────────┐  │
        │                                                    │  │
        ▼                                                    │  │
  202 { adId, status: "PENDING" }                           │  │
                                                            │  │
  ┌─────────────────────────────────────────────────────────┘  │
  ▼                                                            │
IMAGE WORKER (image.worker.ts)                                 │
  ├── Calls gemini.service.generateImagePrompt()               │
  │     └── Gemini writes a photorealistic FLUX/OpenAI prompt  │
  │           using brand tone, colors, USPs, audience         │
  ├── Calls openaiImageService.generateImage(prompt)           │
  │     └── gpt-image-2: single API call, done in ~15s         │
  └── Saves imageUrl to Redis hash ad:{adId}                   │
        status → IMAGE_READY (or COMPLETED if video done)      │
                                                               │
  ┌────────────────────────────────────────────────────────────┘
  ▼
VIDEO WORKER (video.worker.ts)
  ├── Calls gemini.service.generateVideoPrompt()
  │     └── Gemini writes a cinematic Seedance prompt
  ├── Calls falVideoService.submitTextToVideoJob(prompt)
  │     └── Submits to fal.ai Seedance — returns requestId
  └── Polls falVideoService.pollJobStatus() every 15s
        └── On COMPLETED: saves videoUrl to Redis
              status → COMPLETED
```

**Key design choice — why BullMQ?**
Redis-backed job queue means if the server crashes mid-generation, the job is not lost — it retries. Workers run in the same Node process as the HTTP server but independently.

**Key file:** `src/queues/workers/image.worker.ts`
- No poll loop for images — gpt-image-2 is synchronous, returns in one call
- Mock mode (`MOCK_GENERATION=true`): skips all API calls, uses a placeholder image URL. Useful for testing the queue pipeline without spending credits.

**Key file:** `src/queues/workers/video.worker.ts`
- Has a poll loop (every 15s, max 40 polls = 10 min timeout) because Seedance is async
- `lockDuration: 900_000` + `lockRenewTime: 15_000` — BullMQ renews the job lock every 15s so it doesn't expire while waiting

---

### Flow 3 — Preview

```
GET /api/v1/ads/:id/preview
        │
        ▼
  ads.controller.ts → preview()
        └── ads.service.ts → getById()
              ├── Reads base metadata from Redis key: ad:meta:{id}
              └── Merges live status from Redis hash: ad:{id}
                    (status, imageStatus, videoStatus, imageUrl, videoUrl)
        │
        ▼
  Returns HTML page (dark theme) showing:
  ├── Generated image (or "not ready" placeholder)
  ├── Generated video (autoplay loop)
  ├── Ad headlines as pills
  ├── Ad descriptions
  ├── Hashtags
  └── Direct URLs to image/video files
```

---

## Redis Data Model

Two keys per ad:

| Key | Type | Contents |
|-----|------|----------|
| `ad:meta:{id}` | JSON string | Full `GeneratedAd` object (snapshot at creation time) |
| `ad:{id}` | Hash | Live mutable fields: status, imageStatus, videoStatus, imageUrl, videoUrl, etc. |

`getById()` in `ads.service.ts` reads both and merges them — the JSON snapshot has the ad copy and job list, the hash has the current live status.

Similarly for analysis:
| Key | Type | Contents |
|-----|------|----------|
| `analysis:{id}` | JSON string | Full `WebsiteAnalysis` object (7-day TTL) |

---

## File-by-File Reference

### Entry & Setup

**`src/server.ts`**
Starts everything. Calls `createApp()`, connects Redis, starts image and video workers, binds to port. Handles graceful shutdown on SIGTERM/SIGINT — waits up to 30s for in-flight requests to finish.

**`src/app.ts`**
Builds the Express app. Middleware order matters:
1. `requestId` — stamps every request with a UUID for tracing
2. `requestLogger` — logs method/path/status/duration
3. `helmet` — security headers
4. `cors` — allows origins from `CORS_ALLOWED_ORIGINS` env
5. `express.json` — parses body, max 10kb
6. `globalRateLimiter` — 100 req/15min
7. Routes
8. 404 handler
9. `errorHandler` — catches everything, formats response

---

### Config

**`src/config/index.ts`**
Single `config` object. Uses `requireEnv()` for mandatory keys (throws on startup if missing) and `optionalEnv()` with fallbacks for optional ones. Model IDs are `.trim()`-ed to avoid whitespace bugs from `.env` formatting.

**`src/config/logger.ts`**
Winston logger. JSON format everywhere. Dev gets colorized console output. Logs rotate daily, kept 14 days.

**`src/config/redis.ts`**
ioredis singleton. `lazyConnect: true` so it doesn't crash on import if Redis is down — it crashes when you actually try to use it. `maxRetriesPerRequest: null` is required for BullMQ to work correctly.

---

### Errors

All errors extend `AppError` which has `statusCode`, `errorCode`, `isOperational`, `timestamp`.

| Class | Status | When |
|-------|--------|------|
| `ValidationError` | 400 | Bad request body (Zod) |
| `NotFoundError` | 404 | Redis key missing |
| `ExternalServiceError` | 502 | Gemini/OpenAI/fal/Meta API failed |

`errorHandler.ts` checks `err.isOperational` — if true it's a known error and the message is safe to show the client. If false (unexpected crash), it returns a generic "Internal server error" and logs the full stack.

---

### Modules

Each module follows the same pattern: `schema.ts` → `controller.ts` → `service.ts` + `routes.ts`.

**Analysis module** (`src/modules/analysis/`)
- `schema.ts`: validates `{ url }` — must be a valid URL
- `service.ts`: runs `urlValidator` then calls Gemini, stores in Redis
- Controller returns 201 with the full analysis including all ad copies

**Ads module** (`src/modules/ads/`)
- `schema.ts`: `{ analysisId, formats[], imageOptions?, videoOptions? }`
- `service.ts`:
  - `generateAds()` — builds `brandContext` from analysis, enqueues jobs, stores initial ad state
  - `getById()` — merges Redis JSON + hash (the live status merge pattern)
  - `recoverFromFal()` — if a job failed but fal.ai actually finished, call this with the fal `requestId` to manually pull the result into Redis

**Campaigns module** (`src/modules/campaigns/`) — currently commented out in `app.ts`
- Will create Meta campaigns when un-commented and Meta keys are added

**Metrics module** (`src/modules/metrics/`) — currently commented out in `app.ts`
- Will pull Meta Insights data with 15-min Redis cache

---

### Services

**`src/services/gemini/gemini.service.ts`**

Three public methods:
- `analyzeWebsite(url)` — Gemini reads the URL, returns structured brand data + ad copies for all formats in 2 total API calls
- `generateImagePrompt(brandContext, adCopy)` — asks Gemini to write a detailed photorealistic prompt for gpt-image-2, using brand tone/color/USPs. Falls back to a template if Gemini fails
- `generateVideoPrompt(brandContext, adCopy, duration)` — same but for Seedance, describes scene/camera motion/color grade

The `withRetry()` helper inside this file reads the `retryDelay` field from Google's 429 JSON error body and waits exactly that many seconds before retrying.

**`src/services/gemini/gemini.prompts.ts`**

All Gemini prompt templates live here. Key prompts:
- `websiteAnalysisPrompt(url)` — instructs Gemini to return a specific JSON structure
- `allAdCopiesPrompt(...)` — generates SINGLE_IMAGE + VIDEO + CAROUSEL copy in one shot
- `geminiImagePromptRequest(brand, adCopy)` — asks Gemini to write a FLUX-optimized prompt with photographic details
- `geminiVideoPromptRequest(brand, adCopy, duration)` — asks for a Seedance-optimized video prompt with camera movement descriptions

The `TONE_VISUAL_MAP` translates brand tone words into specific visual language:
- `luxury` → "dark moody lighting, gold accents, shallow depth of field"
- `playful` → "vibrant colors, dynamic angles, energetic composition"
- etc.

**`src/services/openai/openai.image.service.ts`**

Thin wrapper around `openai.images.generate()` with `gpt-image-2`. Synchronous — no polling. Quality and model configurable via `.env`. Returns `{ imageUrls[], seed: 0 }` to match the shape the worker expects.

**`src/services/fal/fal.image.service.ts`**

Still exists but no longer used by the image worker (which switched to OpenAI). Used by `recoverFromFal()` in the ads service for manually recovering a failed FLUX job. Handles 3 FLUX variants:
- `flux-2-pro` — no steps/guidance params
- `flux/schnell` — 4 inference steps, no guidance
- `flux/dev` — full params (28 steps, guidance scale)

**`src/services/fal/fal.video.service.ts`**

Handles Seedance video generation. Two submission methods:
- `submitTextToVideoJob(prompt, options)` — text-to-video
- `submitImageToVideoJob(imageUrl, prompt, options)` — image-to-video (animates a still image)

Both use fal.ai's async queue pattern — submit returns a `requestId`, then you poll `pollJobStatus()` until COMPLETED. Response parsing handles both `result.data.video.url` and `result.video.url` (fal.ai wraps responses differently between SDK versions).

**`src/services/cache/cache.service.ts`**

Redis wrapper. Two access patterns:
- `get/set` — stores JSON-serialized objects with optional TTL
- `hget/hset/hgetall` — Redis hash operations for mutable live state (ad status, URLs)
- `getOrSet(key, factory, ttl)` — cache-aside pattern: returns cached value or calls factory and caches the result

---

### Queues

**`src/queues/queue.config.ts`**

BullMQ connection config + queue names. `removeOnComplete: { count: 100 }` keeps the last 100 completed jobs visible in queue dashboards. `removeOnFail: { count: 500 }` keeps failed jobs for debugging.

**`src/queues/image.queue.ts` / `video.queue.ts` / `publish.queue.ts`**

Just queue instances. Image: 3 retries, 5s backoff. Video: 3 retries, 15s backoff. Publish: 5 retries, 10s backoff.

**`src/queues/workers/image.worker.ts`**

```
Job arrives
  → if MOCK_GENERATION: sleep 2s, return picsum.photos URL
  → generate prompt via Gemini (or use fallback template)
  → call openaiImageService.generateImage()  ← synchronous, ~15s
  → write imageUrl, imageStatus=COMPLETED to Redis
  → if video already done: set status=COMPLETED, else IMAGE_READY
```

**`src/queues/workers/video.worker.ts`**

```
Job arrives
  → if MOCK_GENERATION: sleep 3s, return sample .mp4 URL
  → generate prompt via Gemini (or use fallback template)
  → submit to fal.ai Seedance → get requestId
  → poll every 15s up to 40 times (10 min)
  → on COMPLETED: write videoUrl, videoStatus=COMPLETED to Redis
  → if image already done: set status=COMPLETED, else VIDEO_READY
  → on FAILED: if image done, still mark ad COMPLETED (partial success)
```

**`src/queues/workers/publish.worker.ts`** (currently unused — Meta commented out)

Idempotent Meta publishing in 4 steps tracked in `job.data.completedSteps[]`:
1. Create Campaign
2. Create AdSet
3. Create AdCreative (uploads image or video to Meta)
4. Create Ad

If the job retries mid-way, it checks `completedSteps` and skips already-done steps.

---

### Types

**`src/types/models.ts`** — core domain types

Key ones to know:
- `WebsiteAnalysis` — full output of Gemini analysis
- `GeneratedAd` — the ad record with status, job refs, image/video URLs
- `AdCopy` — headlines, descriptions, CTAs, hashtags for one format
- `AdStatus` — `PENDING → IMAGE_READY / VIDEO_READY → COMPLETED / FAILED`

**`src/types/jobs.ts`** — BullMQ job payload types

`BrandContext` is the condensed version of analysis data passed into jobs:
```typescript
{
  name, tagline, tone, primaryColor,
  usps, keywords, primaryProduct, audience
}
```
This is what the workers pass to Gemini to write creative prompts.

**`src/types/facebook-nodejs-business-sdk.d.ts`** — hand-written type declarations for the Meta SDK (the package has no TypeScript types)

---

### Utils

**`src/utils/asyncHandler.ts`** — wraps async Express handlers so thrown errors go to `errorHandler` instead of crashing the process

**`src/utils/urlValidator.ts`** — blocks SSRF attacks by rejecting localhost/internal IPs before passing a URL to Gemini

**`src/utils/retry.ts`** — generic `withRetry(fn, attempts, delay, backoffFactor)` used by the Meta campaign service

**`src/utils/crypto.ts`** — AES-256-GCM encrypt/decrypt, used for storing Meta tokens securely

---

## Environment Variables Quick Reference

| Variable | Required | Default | Purpose |
|----------|----------|---------|---------|
| `GEMINI_API_KEY` | Yes | — | Google AI Studio key |
| `GEMINI_MODEL` | No | `gemini-2.5-flash-lite` | Model ID |
| `OPENAI_API_KEY` | Yes | — | OpenAI key for gpt-image-2 |
| `OPENAI_IMAGE_MODEL` | No | `gpt-image-2` | Image model |
| `OPENAI_IMAGE_QUALITY` | No | `medium` | `low` / `medium` / `high` |
| `FAL_KEY` | Yes | — | fal.ai key for video |
| `FAL_SEEDANCE_TEXT_MODEL` | No | `bytedance/seedance-2.0/text-to-video` | Video T2V model |
| `FAL_SEEDANCE_IMAGE_MODEL` | No | `bytedance/seedance-2.0/fast/image-to-video` | Video I2V model |
| `MOCK_GENERATION` | No | `false` | Skip all AI calls, use fake URLs |
| `REDIS_HOST` | No | `localhost` | Redis host |
| `META_*` | Yes (startup) | dummy values | Meta Ads credentials |

---

## API Endpoints (Active)

| Method | Path | What it does |
|--------|------|--------------|
| `GET` | `/health` | Returns `{ status: "ok" }` |
| `POST` | `/api/v1/analysis` | Analyze website, generate ad copy |
| `GET` | `/api/v1/analysis/:id` | Get cached analysis |
| `POST` | `/api/v1/ads/generate` | Queue image + video generation |
| `GET` | `/api/v1/ads/:id` | Get ad with current status |
| `GET` | `/api/v1/ads/:id/status` | Poll status (imageStatus, videoStatus) |
| `GET` | `/api/v1/ads/:id/preview` | HTML preview page with image + video |
| `POST` | `/api/v1/ads/:id/recover` | Manually recover result from fal.ai |

---

## Typical Full Run

```bash
# 1. Analyze a website
curl -X POST localhost:3000/api/v1/analysis \
  -H "Content-Type: application/json" \
  -d '{"url":"https://example.com"}'
# → returns analysisId

# 2. Generate ads
curl -X POST localhost:3000/api/v1/ads/generate \
  -H "Content-Type: application/json" \
  -d '{"analysisId":"<id>","formats":["SINGLE_IMAGE","VIDEO"]}'
# → returns adId (202 Accepted)

# 3. Poll until done
curl localhost:3000/api/v1/ads/<adId>/status

# 4. View in browser
open http://localhost:3000/api/v1/ads/<adId>/preview
```
