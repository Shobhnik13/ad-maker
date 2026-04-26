# Ad Maker — Backend Architecture

## What This App Does

A user submits their website URL. The backend:
1. Uses **Gemini AI** to analyze the site and generate ad copy (headlines, descriptions, CTAs)
2. Uses **fal.ai** to generate image ads (FLUX model) and video ads (Seedance 2 model)
3. Publishes the generated ads to **Meta (Facebook) Ads** via their API
4. Exposes a **metrics dashboard** with live ad performance data from Meta Insights

---

## High-Level Request Flow

```
Client
  │
  ├─ POST /api/v1/analysis         → Gemini analyzes website → returns ad copy
  ├─ POST /api/v1/ads/generate     → Enqueues image + video generation jobs → returns adId
  │     └─ [background] image worker: FLUX via fal.ai (10-30s)
  │     └─ [background] video worker: Seedance 2 via fal.ai (1-5 min)
  ├─ GET  /api/v1/ads/:id/status   → Poll until status = COMPLETED
  ├─ POST /api/v1/campaigns        → Enqueues Meta publish job → returns campaignId
  │     └─ [background] publish worker: Campaign → AdSet → Creative → Ad on Meta
  └─ GET  /api/v1/metrics/...      → Meta Insights API (cached 15 min in Redis)
```

---

## Folder Structure Explained

```
src/
├── server.ts           Entry point. Connects Redis, starts HTTP server, starts BullMQ workers.
├── app.ts              Express factory. Registers all middleware and routes. No I/O here.
│
├── config/
│   ├── index.ts        Reads all env vars into a typed `config` object. Fails fast on missing keys.
│   ├── redis.ts        Singleton ioredis connection. Used by both the cache service and BullMQ.
│   └── logger.ts       Winston logger (colorized in dev, JSON in prod, daily rotating log files).
│
├── types/
│   ├── models.ts       Domain interfaces: WebsiteAnalysis, GeneratedAd, MetaCampaign, InsightMetric, etc.
│   ├── jobs.ts         BullMQ job payload types for image/video/publish jobs.
│   ├── api.ts          HTTP response shapes: SuccessResponse<T>, ErrorResponse, PaginatedResponse<T>.
│   └── facebook-nodejs-business-sdk.d.ts   Hand-written type declarations for the untyped Meta SDK.
│
├── errors/
│   ├── AppError.ts             Abstract base. Has statusCode, errorCode, isOperational flag.
│   ├── ValidationError.ts      400 – bad request body (Zod failures).
│   ├── NotFoundError.ts        404 – resource missing from Redis.
│   └── ExternalServiceError.ts 502 – Gemini / fal.ai / Meta API failure (wraps third-party errors).
│
├── middleware/
│   ├── requestId.ts      Adds a UUID to req.requestId on every request. Used for log tracing.
│   ├── requestLogger.ts  Logs method, path, status code, duration on res.finish.
│   ├── errorHandler.ts   Global Express error handler. Formats all errors into { success, error } JSON.
│   │                     Distinguishes operational (AppError) vs unexpected (plain Error) to avoid leaking internals.
│   ├── rateLimiter.ts    express-rate-limit: global 100/15min, analysis routes 10/15min.
│   └── validate.ts       Zod middleware factory: validate(schema) for body, validateQuery(schema) for query params.
│
├── utils/
│   ├── asyncHandler.ts   Wraps async Express handlers so thrown errors reach the error middleware.
│   ├── retry.ts          Exponential backoff helper. Used by Meta campaign service.
│   ├── urlValidator.ts   Blocks SSRF attacks by rejecting localhost/private IPs before passing URLs to Gemini.
│   └── crypto.ts         AES-256-GCM encrypt/decrypt for sensitive token storage (Meta tokens in Redis).
│
├── services/             Pure business logic. No Express types. Testable in isolation.
│   │
│   ├── gemini/
│   │   ├── gemini.service.ts   Main Gemini client (@google/genai). Two operations:
│   │   │                       1. analyzeWebsite(url) — uses URL Context Tool to fetch live site, returns WebsiteAnalysis
│   │   │                       2. generateAdCopy(brand, usps, audience, format) — returns AdCopy with headlines/descriptions/CTAs
│   │   └── gemini.prompts.ts   Prompt template functions (separate from service so they're easy to tune).
│   │                           Also contains imagePromptFromAdCopy() and videoPromptFromAdCopy() used by workers.
│   │
│   ├── fal/
│   │   ├── fal.image.service.ts   FLUX image generation. Three methods:
│   │   │                          submitImageJob(prompt) → requestId
│   │   │                          pollJobStatus(requestId) → IN_QUEUE | IN_PROGRESS | COMPLETED | FAILED
│   │   │                          getJobResult(requestId) → { imageUrls[], seed }
│   │   └── fal.video.service.ts   Seedance 2 video generation. Same three methods plus:
│   │                              submitTextToVideoJob() — text prompt only
│   │                              submitImageToVideoJob() — animates a FLUX image (preferred path)
│   │
│   ├── meta/
│   │   ├── meta.client.ts           Initializes facebook-nodejs-business-sdk with META_ACCESS_TOKEN.
│   │   ├── meta.campaign.service.ts Creates the full Meta ad hierarchy: Campaign → AdSet → AdCreative → Ad.
│   │   │                            Each step has retry(3x exponential backoff).
│   │   └── meta.insights.service.ts Fetches impressions/clicks/CTR/spend/ROAS from Meta Insights API.
│   │                                Results cached in Redis for 15 minutes to stay under rate limits.
│   │
│   └── cache/
│       └── cache.service.ts   Thin Redis wrapper. get/set/del with JSON serialization.
│                              getOrSet(key, factory, ttl) implements cache-aside pattern.
│                              hset/hget/hgetall for hash-based job state (ad status tracking).
│
├── queues/               BullMQ async job infrastructure. Required because image/video generation takes minutes.
│   │
│   ├── queue.config.ts   Shared Redis connection options and default job retry settings.
│   ├── image.queue.ts    Queue for FLUX image jobs. Concurrency: 5, retry: 3x.
│   ├── video.queue.ts    Queue for Seedance video jobs. Concurrency: 2 (slower jobs), retry: 3x.
│   ├── publish.queue.ts  Queue for Meta publish jobs. Concurrency: 3, retry: 5x.
│   └── index.ts          Re-exports all queues.
│   │
│   └── workers/
│       ├── image.worker.ts    Processes image jobs using the moveToDelayed pattern:
│       │                      First execution: submits to fal.ai, stores requestId, delays 10s.
│       │                      Subsequent executions: polls status. On COMPLETE: writes imageUrl to Redis.
│       ├── video.worker.ts    Same pattern, 30s poll interval. Prefers image-to-video (I2V) if
│       │                      a FLUX image is available, otherwise falls back to text-to-video.
│       └── publish.worker.ts  Sequential Meta API calls with idempotency (tracks completed steps
│                              in job data so retries skip already-created resources).
│
└── modules/              HTTP layer. Thin controllers that call services.
    │
    ├── analysis/
    │   ├── analysis.schema.ts    Zod: { url: string (URL), formats?: AdFormat[] }
    │   ├── analysis.service.ts   Calls GeminiService, stores result in Redis (7-day TTL).
    │   ├── analysis.controller.ts
    │   └── analysis.routes.ts    POST / (with analysis rate limiter), GET /:id
    │
    ├── ads/
    │   ├── ads.schema.ts         Zod: { analysisId, formats[], imageOptions?, videoOptions? }
    │   ├── ads.service.ts        Fetches analysis, enqueues image+video jobs, stores ad skeleton in Redis.
    │   │                         getById() merges static ad metadata with live job state from Redis hashes.
    │   ├── ads.controller.ts
    │   └── ads.routes.ts         POST /generate, GET /:id, GET /:id/status
    │
    ├── campaigns/
    │   ├── campaigns.schema.ts   Zod: { adId, name, objective, dailyBudget, targeting, schedule }
    │   ├── campaigns.service.ts  Creates internal campaign record, enqueues Meta publish job.
    │   │                         PATCH merges live Meta status from Redis hashes.
    │   ├── campaigns.controller.ts
    │   └── campaigns.routes.ts   POST /, GET /:id, PATCH /:id
    │
    └── metrics/
        ├── metrics.schema.ts     Zod: { since: YYYY-MM-DD, until: YYYY-MM-DD }
        ├── metrics.service.ts    Resolves internal IDs → Meta IDs from Redis, calls InsightsService.
        ├── metrics.controller.ts
        └── metrics.routes.ts     GET /campaigns/:id, GET /ads/:adId, GET /summary
```

---

## State Management (Redis Key Design)

There's no SQL database — all state lives in Redis. Each entity uses two keys:

| Key pattern | Type | What it stores |
|-------------|------|----------------|
| `analysis:{uuid}` | JSON string | Full `WebsiteAnalysis` object (7-day TTL) |
| `ad:meta:{uuid}` | JSON string | Snapshot of `GeneratedAd` at creation time (30-day TTL) |
| `ad:{uuid}` | Hash | Live mutable state: `status`, `imageStatus`, `videoStatus`, `imageUrl`, `videoUrl`, `selectedImageUrl` |
| `campaign:meta:{uuid}` | JSON string | Snapshot of `MetaCampaign` at creation time (90-day TTL) |
| `campaign:{uuid}` | Hash | Live state: `publishStatus`, `metaCampaignId`, `metaAdSetId`, `metaCreativeId`, `metaAdId`, `metaStatus` |
| `metrics:campaign:{id}:{since}:{until}` | JSON string | Cached Insights API response (15-min TTL) |
| `metrics:ad:{id}:{since}:{until}` | JSON string | Cached per-ad insights (15-min TTL) |

**Why two keys per entity?** The JSON key holds the creation-time snapshot (immutable, full structure). The hash key holds frequently-updated mutable fields. Workers update only hash fields — no need to re-serialize the full object on every status change.

---

## BullMQ Worker Pattern (moveToDelayed)

fal.ai generation jobs take 10 seconds to 5 minutes. Blocking a worker thread for that long wastes concurrency slots. Instead, workers use BullMQ's `moveToDelayed` API:

```
Job picked up by worker
  │
  ├─ First run: no falRequestId in job.data
  │   → Submit job to fal.ai → get requestId
  │   → job.updateData({ falRequestId })
  │   → job.moveToDelayed(now + 10_000)   ← releases worker slot immediately
  │
  └─ Subsequent runs: falRequestId exists
      → Poll fal.ai status
      → If IN_QUEUE or IN_PROGRESS: moveToDelayed again
      → If COMPLETED: fetch result, write to Redis, done
      → If FAILED: throw → BullMQ retry logic kicks in
```

This means a 3-minute video job consumes a worker slot for ~1ms per check, not 3 minutes.

---

## Error Handling Strategy

All errors flow to `src/middleware/errorHandler.ts` via Express's `next(err)`. The `asyncHandler` wrapper catches promise rejections so you never need try/catch in controllers.

```
AppError (isOperational = true)
  ├─ ValidationError (400)   — safe to expose message to client
  ├─ NotFoundError (404)     — safe to expose message to client
  └─ ExternalServiceError (502) — message says "service failed", internal details NOT leaked

Plain Error / unknown (isOperational = false)
  └─ Returns generic 500 "unexpected error", full stack logged internally
```

All third-party SDK errors (Gemini, fal.ai, Meta) are caught at the service boundary and re-thrown as `ExternalServiceError`. The rest of the codebase only handles `AppError` subclasses.

---

## Middleware Execution Order

Every request passes through this chain in order:

```
1. requestId         ← Attach UUID (used in all log lines for that request)
2. requestLogger     ← Log method + path on response finish
3. helmet()          ← Set security headers (CSP, HSTS, X-Frame-Options, etc.)
4. cors()            ← Allow requests from CORS_ALLOWED_ORIGINS only
5. express.json()    ← Parse body, max 10kb (prevents large payload attacks)
6. globalRateLimiter ← 100 req/15min per IP
7. Routes            ← analysis also gets analysisRateLimiter (10 req/15min)
8. notFoundHandler   ← 404 for unmatched routes
9. errorHandler      ← Catches all errors thrown above, formats response
```

---

## Environment Variables Reference

| Variable | Required | Purpose |
|----------|----------|---------|
| `GEMINI_API_KEY` | Yes | Google AI Studio API key |
| `GEMINI_MODEL` | No | Default: `gemini-2.5-flash-lite` |
| `FAL_KEY` | Yes | fal.ai API key (covers FLUX + Seedance) |
| `META_APP_ID` | Yes | Facebook App ID |
| `META_APP_SECRET` | Yes | Facebook App Secret |
| `META_ACCESS_TOKEN` | Yes | Long-lived System User token for Meta Ads API |
| `META_AD_ACCOUNT_ID` | Yes | Format: `act_XXXXXXXXXX` |
| `REDIS_HOST` / `REDIS_PORT` | No | Default: `localhost:6379` |
| `PORT` | No | Default: `3000` |
| `CORS_ALLOWED_ORIGINS` | No | Comma-separated origins for frontend |

---

## API Reference

| Method | Path | Description | Response |
|--------|------|-------------|----------|
| GET | `/health` | Health check | `{ status: "ok" }` |
| POST | `/api/v1/analysis` | Analyze website + generate ad copy | `WebsiteAnalysis` |
| GET | `/api/v1/analysis/:id` | Retrieve analysis result | `WebsiteAnalysis` |
| POST | `/api/v1/ads/generate` | Start image + video generation | `GeneratedAd` (status: PENDING) |
| GET | `/api/v1/ads/:id` | Get ad with current status | `GeneratedAd` |
| GET | `/api/v1/ads/:id/status` | Lightweight status poll | `{ status, imageStatus, videoStatus }` |
| POST | `/api/v1/campaigns` | Publish ad to Meta Ads | `MetaCampaign` (status: PUBLISHING) |
| GET | `/api/v1/campaigns/:id` | Get campaign + Meta IDs | `MetaCampaign` |
| PATCH | `/api/v1/campaigns/:id` | Pause or resume campaign | `MetaCampaign` |
| GET | `/api/v1/metrics/campaigns/:id` | Campaign insights from Meta | `InsightMetric[]` |
| GET | `/api/v1/metrics/ads/:adId` | Per-ad performance | `InsightMetric[]` |
| GET | `/api/v1/metrics/summary` | Account-level summary | `MetricsSummary` |

All endpoints return `{ success: true, data: T }` on success and `{ success: false, error: { code, message, requestId } }` on failure.

---

## Key Dependencies

| Package | Version | Why |
|---------|---------|-----|
| `express` | 4 | HTTP framework |
| `@google/genai` | 1.x | Gemini API SDK (new, replaces deprecated `@google/generative-ai`) |
| `@fal-ai/client` | 1.x | fal.ai SDK for FLUX + Seedance 2 |
| `facebook-nodejs-business-sdk` | 24.x | Meta Ads API |
| `bullmq` | 5.x | Redis-backed job queue for async generation |
| `ioredis` | 5.x | Redis client (used by both cache and BullMQ) |
| `zod` | 3.x | Runtime schema validation for all request inputs |
| `winston` | 3.x | Structured logging with daily file rotation |
| `helmet` | 7.x | Sets security HTTP headers automatically |
| `express-rate-limit` | 7.x | Per-IP rate limiting |

---

## Running Locally

```bash
# 1. Set up env
cp .env.example .env
# Edit .env with your API keys

# 2. Start Redis
docker-compose up -d

# 3. Start dev server (hot reload)
npm run dev

# 4. Test
curl http://localhost:3000/health
curl -X POST http://localhost:3000/api/v1/analysis \
  -H "Content-Type: application/json" \
  -d '{"url":"https://stripe.com"}'
```
