# MongoDB Migration + Full Product Plan

## Overview

Move all persistent state from Redis to MongoDB. Redis becomes queue-only (BullMQ + SETNX publish lock). The product gets a proper launch history, per-launch dashboards, creatives viewer, and Meta analytics — no auth required, but user-ready schema.

---

## Redis — What Stays

| Key | Why it stays |
|-----|-------------|
| `bull:*` | BullMQ internals — can't move |
| `ad:publish-lock:{adId}` | Atomic SETNX — needs Redis |
| `metrics:campaign:*` and `metrics:ad:*` | 15-min Meta API cache — fine in Redis |

Everything else moves to MongoDB.

---

## MongoDB — Collections

### Collection: `launches`

One document per `POST /api/v1/launch`. Workers update it in-place as steps progress.

```ts
{
  _id: ObjectId,

  // Internal IDs (used as BullMQ job references)
  adId:       string,   // UUID
  campaignId: string,   // UUID

  // Identity (ready for multi-user later)
  userId: string,       // 'default' until auth is added

  // Input
  url:          string,
  campaignName: string,
  formats:      ('SINGLE_IMAGE' | 'VIDEO')[],
  objective:    string,
  dailyBudget:  number,

  // Campaign settings (for Meta publish)
  settings: {
    bidStrategy: string,
    targeting:   object,
    schedule:    { startTime: string, endTime: string | null }
  },

  // Live step state — workers update these
  steps: {
    analysis: {
      status:      'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED',
      startedAt?:  Date,
      completedAt?: Date,
      error?:      string,
    },
    image: {
      status:      'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'SKIPPED',
      urls:        string[],    // saved after COMPLETED
      startedAt?:  Date,
      completedAt?: Date,
      error?:      string,
    } | null,                   // null when format not requested
    video: {
      status:          'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'SKIPPED',
      url?:            string,
      thumbnailUrl?:   string,
      durationSeconds?: number,
      startedAt?:      Date,
      completedAt?:    Date,
      error?:          string,
    } | null,
    campaign: {
      status:      'PENDING' | 'PUBLISHING' | 'PUBLISHED' | 'FAILED' | 'SKIPPED',
      startedAt?:  Date,
      completedAt?: Date,
      error?:      string,
    },
  },

  // Filled by analysis worker
  adCopy?: {
    headlines:    string[],
    descriptions: string[],
    ctas:         string[],
    hashtags:     string[],
  },
  brandContext?: object,   // full BrandContext for image/video workers

  // Filled by publish worker
  metaIds: {
    metaCampaignId: string | null,
    metaAdSetId:    string | null,
    metaCreativeId: string | null,
    metaAdId:       string | null,
  },

  createdAt: Date,
  updatedAt: Date,
}
```

**Indexes:**
- `{ adId: 1 }` unique — workers look up by adId
- `{ userId: 1, createdAt: -1 }` — history list query
- `{ createdAt: -1 }` — default sort

---

## Backend — New Files

### `src/database/mongodb.ts`
```ts
import mongoose from 'mongoose';
import { config } from '../config';
import { logger } from '../config/logger';

export async function connectMongoDB(): Promise<void> {
  await mongoose.connect(config.mongoUri);
  logger.info('MongoDB connected');
}

export async function disconnectMongoDB(): Promise<void> {
  await mongoose.disconnect();
}
```

### `src/models/Launch.ts`
Mongoose schema matching the document above. Export `Launch` model.

Key schema options:
- `timestamps: true` — auto `createdAt` / `updatedAt`
- `strict: false` on `brandContext` subdoc (arbitrary Gemini output)

### `src/repositories/launch.repository.ts`
```ts
class LaunchRepository {
  // Create document at launch time
  create(input: CreateLaunchInput): Promise<LaunchDoc>

  // Workers look up by adId (UUID)
  findByAdId(adId: string): Promise<LaunchDoc | null>

  // History list — optionally filter by userId
  findAll(userId?: string): Promise<LaunchDoc[]>

  // Atomic step update (workers call this)
  updateStep(
    adId: string,
    step: 'analysis' | 'image' | 'video' | 'campaign',
    patch: Partial<StepState>
  ): Promise<void>

  // Save adCopy + brandContext after analysis completes
  saveAnalysisResult(adId: string, adCopy: AdCopy, brandContext: BrandContext): Promise<void>

  // Save image URLs atomically (URLs first, status second handled by updateStep)
  // → just call updateStep('image', { urls, status: 'COMPLETED', completedAt })

  // Publish worker saves Meta IDs
  updateMetaIds(adId: string, metaIds: Partial<MetaIds>): Promise<void>
}

export const launchRepository = new LaunchRepository();
```

---

## Backend — Modified Files

### `src/config/index.ts`
Add:
```ts
mongoUri: requireEnv('MONGODB_URI'),
```

### `src/server.ts`
```ts
import { connectMongoDB, disconnectMongoDB } from './database/mongodb';

// In start():
await connectMongoDB();

// In graceful shutdown:
await disconnectMongoDB();
```

### `src/modules/launch/launch.service.ts`
Replace all `cacheService.hset` calls with `launchRepository.create(...)`.

Remove:
- `cacheService.hset('ad:...')` calls
- `cacheService.hset('campaign:...')` calls
- `cacheService.set('campaign:meta:...')` call
- `cacheService.set('ad:pending-campaign:...')` — publish data now stored in MongoDB doc itself

The `analysisQueue.add()` payload stays unchanged (BullMQ job data is Redis-only, self-contained).

### `src/modules/launch/launch.controller.ts`
Replace `cacheService.hgetall` with `launchRepository.findByAdId`.

Add handlers:
```ts
async listLaunches(req, res)  // GET /api/v1/launches
async getLaunch(req, res)     // GET /api/v1/launches/:id
async getAnalytics(req, res)  // GET /api/v1/launches/:id/analytics  — calls meta.insights.service
```

### `src/modules/launch/launch.routes.ts`
```ts
GET  /               → listLaunches
GET  /:id            → getLaunch          (by adId or _id)
GET  /:id/analytics  → getAnalytics
POST /launch         → launch             (existing)
GET  /launch/status/:id → getStatus       (existing, now reads MongoDB)
```

### `src/queues/workers/analysis.worker.ts`
Replace Redis hsets with:
```ts
await launchRepository.updateStep(adId, 'analysis', { status: 'PROCESSING', startedAt: new Date() });
// ... run Gemini ...
await launchRepository.saveAnalysisResult(adId, adCopy, brandContext);
await launchRepository.updateStep(adId, 'analysis', { status: 'COMPLETED', completedAt: new Date() });
```

Remove:
- `cacheService.hset('ad:...', 'analysisStatus', ...)` calls
- `cacheService.set('ad:meta:...')` — data is in MongoDB doc now
- `cacheService.set('ad:pending-campaign:...')` — not needed, publish data read from MongoDB

The publish job data for `orchestrator.ts` comes from `launchRepository.findByAdId(adId)` instead of `cacheService.get('ad:pending-campaign:...')`.

### `src/queues/workers/image.worker.ts`
Replace Redis hsets with:
```ts
await launchRepository.updateStep(adId, 'image', { status: 'PROCESSING', startedAt: new Date() });
// ... generate + save to disk ...
// Write URLs first to avoid race condition, then flip status — do this in one call:
await launchRepository.updateStep(adId, 'image', {
  status: 'COMPLETED',
  urls: savedUrls,
  completedAt: new Date()
});
```

Keep disk-save logic (b64 → public/generated/*.png). Keep static serving in app.ts.

### `src/queues/workers/video.worker.ts`
Same pattern:
```ts
await launchRepository.updateStep(adId, 'video', { status: 'PROCESSING', startedAt: new Date() });
// ... fal polling ...
await launchRepository.updateStep(adId, 'video', {
  status: 'COMPLETED',
  url: result.videoUrl,
  thumbnailUrl: result.thumbnailUrl,
  durationSeconds: result.durationSeconds,
  completedAt: new Date()
});
```

### `src/queues/workers/publish.worker.ts`
```ts
await launchRepository.updateStep(adId, 'campaign', { status: 'PUBLISHING', startedAt: new Date() });

// After each Meta API call, save the ID:
await launchRepository.updateMetaIds(adId, { metaCampaignId });
await launchRepository.updateMetaIds(adId, { metaAdSetId });
await launchRepository.updateMetaIds(adId, { metaCreativeId });
await launchRepository.updateMetaIds(adId, { metaAdId });

await launchRepository.updateStep(adId, 'campaign', { status: 'PUBLISHED', completedAt: new Date() });
```

The worker reads `selectedImageUrl` / `selectedVideoUrl` from MongoDB doc (`steps.image.urls[0]`, `steps.video.url`) instead of Redis.

### `src/queues/orchestrator.ts`
`tryQueuePublish` currently:
1. `hgetall('ad:{adId}')` to check image/video status
2. `get('ad:pending-campaign:{adId}')` to get publish job data

Replace with:
```ts
const launch = await launchRepository.findByAdId(adId);
// check launch.steps.image.status, launch.steps.video.status
// build publishData from launch fields directly
```

Keep `redis.setnx('ad:publish-lock:{adId}', ...)` — still needs Redis for atomicity.

---

## `src/modules/launch/launch.controller.ts` — Status Response Shape

`getStatus` (polling during active generation):
```json
{
  "adId": "...",
  "analysis":  { "status": "COMPLETED" },
  "image":     { "status": "PROCESSING", "urls": [] },
  "video":     { "status": "PENDING",    "urls": [] },
  "campaign":  { "status": "PENDING" }
}
```

`getLaunch` (full doc for dashboard):
```json
{
  "_id": "...",
  "adId": "...",
  "url": "https://example.com",
  "campaignName": "...",
  "formats": ["SINGLE_IMAGE", "VIDEO"],
  "createdAt": "...",
  "steps": {
    "analysis":  { "status": "COMPLETED", "completedAt": "..." },
    "image":     { "status": "COMPLETED", "urls": ["..."], "completedAt": "..." },
    "video":     { "status": "COMPLETED", "url": "...", "completedAt": "..." },
    "campaign":  { "status": "PUBLISHED", "completedAt": "..." }
  },
  "metaIds": { "metaCampaignId": "...", "metaAdId": "..." }
}
```

`listLaunches`:
```json
[
  {
    "_id": "...",
    "adId": "...",
    "url": "https://example.com",
    "campaignName": "...",
    "formats": ["SINGLE_IMAGE", "VIDEO"],
    "createdAt": "...",
    "steps": { ... }   // full steps for status badges
  }
]
```

`getAnalytics` (calls existing `meta.insights.service.ts`):
```json
{
  "impressions": 0,
  "clicks": 0,
  "spend": "0.00",
  "ctr": "0.00",
  "cpc": "0.00",
  "cpm": "0.00"
}
```
Returns `{ available: false }` if campaign not yet published.

---

## Frontend

### Page: `/` (Home)

Two tabs:

**"New Campaign" tab** — existing form + step loader. No changes to core flow.

**"History" tab**
- On mount: `GET /api/v1/launches`
- Renders a card per launch:
  - Domain (parsed from URL), campaign name, date
  - Step status pills: Analysis · Image · Video · Campaign (color-coded)
  - Overall status badge: In Progress / Completed / Partial Failure
  - Button: "Open Dashboard" → `/launch/[adId]`

### Page: `/launch/[id]`

Fetched once on mount: `GET /api/v1/launches/:id`

Layout:
```
┌──────────────────────────────────────────────┐
│  ← Back    example.com — Campaign Name       │
│            Created Apr 27 2026               │
├──────────────────────────────────────────────┤
│  STEPS                                        │
│  ┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐│
│  │Analysis│ │ Image  │ │ Video  │ │Campaign││
│  │  ✓     │ │  ✓     │ │  ✓     │ │  ✓     ││
│  │12:03pm │ │12:05pm │ │12:08pm │ │12:09pm ││
│  └────────┘ └────────┘ └────────┘ └────────┘│
├──────────────────────────────────────────────┤
│  CREATIVES                                    │
│  [image grid]    [video player]               │
├──────────────────────────────────────────────┤
│  ANALYTICS            [Fetch Analytics btn]   │
│  Impressions · Clicks · Spend · CTR           │
└──────────────────────────────────────────────┘
```

Step cards: each shows status icon (spinner if in-progress, ✓ done, ✗ failed, — skipped), timestamp, error message if failed.

Creatives section: only shown if `steps.image.urls.length > 0` or `steps.video.url` exists.

Analytics section: "Fetch Analytics" button → `GET /api/v1/launches/:id/analytics`. Shows metrics or "Campaign not yet published" if not available.

### New component: `components/LaunchCard.tsx`
Compact card for history list. Props: `LaunchSummary`. Shows URL, date, status pills per step, dashboard link.

### New component: `components/StepCard.tsx`
Used on dashboard. Props: `{ label, status, completedAt, error }`. Shows icon, label, time, error.

---

## Environment

```env
MONGODB_URI=mongodb://localhost:27017/campfire
```

---

## Install

```bash
# Backend
cd /Users/macbookpro/Desktop/ad-maker
npm install mongoose

# No new frontend deps needed
```

---

## Migration Notes (existing Redis data)

Existing Redis ad/campaign hashes won't be migrated — they expire naturally. Any in-flight generations at deploy time will fail gracefully (worker won't find MongoDB doc). Clean restart recommended.

---

## Implementation Order

1. `mongodb.ts` + `Launch.ts` model + `launch.repository.ts`
2. `config/index.ts` + `server.ts` (connect on startup)
3. `launch.service.ts` (create doc on launch)
4. `launch.controller.ts` (getStatus reads MongoDB; add list/get/analytics)
5. `launch.routes.ts` (new routes)
6. `analysis.worker.ts` (update doc instead of Redis)
7. `image.worker.ts` (same)
8. `video.worker.ts` (same)
9. `publish.worker.ts` (same + metaIds)
10. `orchestrator.ts` (read from MongoDB)
11. Frontend: History tab on `/`
12. Frontend: `/launch/[id]` dashboard page

---

## What Gets Deleted

After migration, these Redis patterns become unused and can be removed from code:
- `cacheService.hset('ad:...')` in workers/service (except via orchestrator's lock)
- `cacheService.hset('campaign:...')` in launch service + publish worker
- `cacheService.set('ad:meta:...')` in analysis worker + ads service
- `cacheService.set('ad:pending-campaign:...')` in analysis worker + launch service
- `cacheService.set('campaign:meta:...')` in launch service

`cacheService` itself stays — still used for metrics cache (`getOrSet`).
