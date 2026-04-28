# Ad Maker — Full Context

## What This Project Is
A backend service + frontend that:
1. Takes a website URL
2. Analyzes it deeply to extract brand intelligence
3. Generates image and video ads using that intelligence
4. Publishes to Meta (currently disabled — banned ad account)

Stack: Node.js/TypeScript, Express, BullMQ (Redis), MongoDB, OpenAI, fal.ai (video), Parallel.ai, Cloudflare R2

---

## Architecture (Current State)

### Analysis Pipeline
```
POST /api/v1/launch
  → analysis.worker.ts
      → parallelService.extractWebsite(url)       [Parallel.ai Extract API — replaces HTML scraping]
          returns raw page content string (max 20k chars)
      → openaiAnalysisService.analyzeWebsite(url)
          internally calls getPageContent() which tries Parallel.ai first, falls back to HTML fetch
          then calls GPT (gpt-4o-mini) with deep buildAnalysisPrompt
          returns structured WebsiteAnalysis JSON with _extended fields
      → builds BrandContext from analysis + _extended
      → queues image.worker + video.worker
```

### Generation Pipeline
```
image.worker.ts
  → openaiAnalysisService.generateImagePrompt(brandContext, adCopy)
  → openaiImageService.generateImage(prompt)    [gpt-image-2 / DALL-E]
  → uploads to Cloudflare R2
  → saves URL to MongoDB

video.worker.ts
  → openaiAnalysisService.generateVideoPrompt(brandContext, adCopy)
  → falVideoService.generateVideo(prompt)       [fal.ai Seedance 2.0]
  → saves URL to MongoDB
```

### State / Persistence
- **MongoDB** — source of truth for all launch state (collection: `launches`)
- **Redis** — BullMQ queues only + `ad:publish-lock:{adId}` SETNX lock
- **Cloudflare R2** — stores generated image/video files

---

## Key Files

### Services
| File | Purpose |
|------|---------|
| `src/services/parallel/parallel.service.ts` | Parallel.ai Extract API — returns page content string |
| `src/services/openai/openai.analysis.service.ts` | GPT analysis + image/video prompt generation |
| `src/services/openai/openai.image.service.ts` | gpt-image-2 image generation |
| `src/services/fal/fal.video.service.ts` | fal.ai Seedance 2.0 video generation |
| `src/services/fal/fal.image.service.ts` | fal.ai image service (exists but not primary) |
| `src/services/cache/cache.service.ts` | Redis wrapper |
| `src/services/r2/r2.service.ts` | Cloudflare R2 upload |

### Workers
| File | Purpose |
|------|---------|
| `src/queues/workers/analysis.worker.ts` | Runs analysis, builds BrandContext, queues generation jobs |
| `src/queues/workers/image.worker.ts` | Generates image via OpenAI |
| `src/queues/workers/video.worker.ts` | Generates video via fal.ai |
| `src/queues/workers/publish.worker.ts` | Meta publish (disabled/broken) |
| `src/queues/orchestrator.ts` | Decides when to trigger publish after image+video done |

### Modules
| File | Purpose |
|------|---------|
| `src/modules/launch/launch.service.ts` | Creates launch in MongoDB, queues analysis job |
| `src/modules/launch/launch.controller.ts` | HTTP handlers |
| `src/modules/launch/launch.routes.ts` | Routes |
| `src/modules/analysis/analysis.service.ts` | Thin wrapper around openaiAnalysisService |
| `src/modules/ads/ads.service.ts` | Alternative direct ad generation (non-launch flow) |

### Data Layer
| File | Purpose |
|------|---------|
| `src/models/Launch.ts` | Mongoose schema for launch documents |
| `src/repositories/launch.repository.ts` | create, findById, findAll, updateStep, updateMeta, saveAnalysisResult |
| `src/database/mongodb.ts` | Mongoose connect/disconnect |

### Types
| File | Purpose |
|------|---------|
| `src/types/models.ts` | WebsiteAnalysis, AdCopy, VisualIntelligence, AnalysisExtended |
| `src/types/jobs.ts` | BrandContext, job data types |

### Config
| File | Purpose |
|------|---------|
| `src/config/index.ts` | All env vars (openai, parallel, fal, redis, mongo, r2, meta) |
| `src/config/logger.ts` | Winston logger |
| `.env` | See env vars section below |

---

## Types — Important Interfaces

### `WebsiteAnalysis` (src/types/models.ts)
```typescript
{
  id, url, createdAt,
  brand: { name, tagline, tone, primaryColor },
  products: [{ name, description, keyFeatures, priceRange }],
  audience: { ageRange, interests, painPoints, demographics },
  usps: string[],
  keywords: string[],
  adCopies: AdCopy[],
  visualIntelligence?: VisualIntelligence,
  _extended?: AnalysisExtended,
}
```

### `AnalysisExtended` (src/types/models.ts)
```typescript
{
  brandVoice, socialProofHighlight, ugcPotential,
  offerMechanics: { hasDiscount, discountDetails, hasGuarantee, guaranteeDetails, hasFreeShipping, freeShippingThreshold, urgencyLanguage },
  emotionalHooks: { fearTriggers, aspirationTriggers, identityStatements, outcomeStatements },
  competitorPositioning: { competitors, differentiators, targetedComparisons },
  audienceLifestyle, audienceAspirations, audienceObjestions,
  productVisualAppearance, productGuarantee, ctaLanguage, offerHighlight,
}
```

### `BrandContext` (src/types/jobs.ts)
```typescript
{
  name, tagline, tone, primaryColor,
  usps, keywords, primaryProduct, audience,
  productAppearance, idealScene, customerProfile, emotionalMood, settingKeywords,
  brandVoice, socialProofHighlight, audienceLifestyle,
  painPoints, aspirations, emotionalHooks,
  offerHighlight, competitorInsights, ugcPotential,
}
```

### `LaunchDocument` (src/models/Launch.ts)
```typescript
{
  adId, campaignId, userId, url, campaignName,
  formats, objective, dailyBudget,
  createdAt, updatedAt,
  steps: {
    analysis: { status, error, completedAt },
    image: { status, urls[], error, completedAt } | null,
    video: { status, urls[], error, completedAt } | null,
    campaign: { status, error, completedAt },
  },
  meta: { metaCampaignId, metaAdSetId, metaCreativeId, metaAdId },
  adCopy: { headlines, descriptions, ctas, hashtags },
  brandContext: BrandContext,
}
```

---

## Environment Variables (.env)

```
NODE_ENV=development
MOCK_GENERATION=false
PORT=3000

REDIS_URL=rediss://...@clear-spider-107949.upstash.io:6379

OPENAI_API_KEY=sk-proj-...
OPENAI_IMAGE_MODEL=gpt-image-2
OPENAI_IMAGE_QUALITY=medium
OPENAI_ANALYSIS_MODEL=gpt-4o-mini

PARALLEL_API_KEY=tQprgOcyUK4709xeXSqttx5WG5pZPHsrDlmZVGdr

FAL_KEY=d3f0e8df-...
FAL_SEEDANCE_TEXT_MODEL=bytedance/seedance-2.0/text-to-video
FAL_SEEDANCE_IMAGE_MODEL=bytedance/seedance-2.0/fast/image-to-video

META_APP_ID=992615013325962
META_APP_SECRET=571383774dbe79c4401049d07e233c95
META_ACCESS_TOKEN=EAAO...
META_AD_ACCOUNT_ID=act_2948670968797751
META_PAGE_ID=1028506223687367
META_API_VERSION=v22.0

RATE_LIMIT_WINDOW_MS=900000
RATE_LIMIT_MAX=100
RATE_LIMIT_ANALYSIS_MAX=10

CORS_ALLOWED_ORIGINS=http://localhost:3001,https://campfire-frontend.vercel.app

MONGO_URI=mongodb+srv://shobhnikw_db_user:...@cluster0.xjb3zc9.mongodb.net/?appName=Cluster0

R2_ACCOUNT_ID=a15aaf8ea68e548b5bdfbf7c4a7c7c69
R2_ACCESS_KEY_ID=53cc5cc63f07ea8fdf3d1fc2ccde4f03
R2_SECRET_ACCESS_KEY=129a724f65fa34b77dffc454bec8fc6d4eace3b04eb9fc065c2e9ceb633be467
R2_BUCKET=campfire-ads
R2_PUBLIC_URL=https://pub-9020129088b549d386eb91d0f7a40d5e.r2.dev
```

**Important:** MongoDB env var is `MONGO_URI` (NOT `MONGODB_URI`).

---

## Frontend

Location: `ad-maker-frontend/` (separate Next.js app)

Deployed: `https://campfire-frontend.vercel.app`

Key pages:
- `/` — New Campaign form + History tab with past launches (polling every 10s for active jobs)
- `/launch/[id]` — Per-launch dashboard: Analysis / Image / Video step cards + creatives display

ServerGate component: shows a loading screen ("Starting server…") while `/health` endpoint is unreachable, then shows main app. Handles Render free tier cold starts.

Campaign tracking (Meta publish step card, analytics section, metaIds) has been **removed** from frontend — Meta ad account is banned.

---

## What's Working
- Full analysis → image → video pipeline via BullMQ
- MongoDB persistence with launch history
- History tab + per-launch dashboard
- Parallel.ai Extract API replaces HTML scraping for richer page content
- GPT deep analysis with extended brand intelligence (emotionalHooks, offerMechanics, visualIntelligence, etc.)
- UGC-style video prompts (shot-by-shot, handheld, real environments)
- Cloudflare R2 for media storage
- TypeScript compiles clean (`npx tsc --noEmit` passes)

---

## What's NOT Done Yet — Next Steps

### 1. Competitor Intelligence Pipeline (backend)

**New files to create:**

`src/services/apify/apify.service.ts`
- Uses Apify `apify~facebook-ads-scraper` actor via REST API
- `scrapeCompetitorAds(competitors: string[], maxPerBrand = 20): Promise<CompetitorAd[]>`
- Graceful degradation: returns `[]` on timeout/error
- Needs: `APIFY_TOKEN` env var

`src/services/openai/openai.competitor.service.ts`
- `identifyCompetitors(brandName, keywords): Promise<string[]>` — GPT returns 5 competitor brand names
- `analyzeCompetitorAds(ads, brandName): Promise<string>` — GPT summarizes what's working across competitor ads, returns 3-4 sentence creative strategy

**Modify `src/queues/workers/analysis.worker.ts`:**
After building brandContext:
1. Call `openaiCompetitorService.identifyCompetitors(...)`
2. Call `apifyService.scrapeCompetitorAds(competitors)` — graceful fallback
3. If ≥5 ads found: call `analyzeCompetitorAds` → set `brandContext.competitorInsights`
4. Pre-generate the image prompt via `openaiAnalysisService.generateImagePrompt(brandContext, adCopy)`
5. Save to MongoDB: `generatedPrompt`, set `generationStatus: 'AWAITING_PROMPT'`
6. **STOP — do NOT queue image/video workers here**

**Modify `src/models/Launch.ts` + `src/repositories/launch.repository.ts`:**
Add fields: `generatedPrompt`, `finalPrompt`, `generationStatus` (`PENDING | AWAITING_PROMPT | GENERATING | DONE | FAILED`)
Add repo methods: `saveGeneratedPrompt(adId, prompt)`, `saveFinalPromptAndStart(adId, prompt)`, `setGenerationStatus(adId, status)`

**New endpoint `POST /api/v1/launches/:id/generate`:**
- Body: `{ prompt?: string }` (optional edited prompt)
- Saves finalPrompt to MongoDB, queues image + video workers with `finalPrompt` in job data
- Sets `generationStatus: 'GENERATING'`

**Modify `src/queues/workers/image.worker.ts` + `video.worker.ts`:**
Use `job.data.finalPrompt` directly if set — skip GPT prompt generation step.

**Add to `src/config/index.ts`:**
```typescript
apify: { token: optionalEnv('APIFY_TOKEN', '') },
```

### 2. Editable Prompt UI (frontend)

`ad-maker-frontend/src/app/launch/[id]/page.tsx`:
- When `generationStatus === 'AWAITING_PROMPT'`: show editable textarea with `generatedPrompt` + "Generate Ads" button
- On submit: `POST /api/v1/launches/:id/generate` with `{ prompt: editedPrompt }`
- On success: refetch, transition to showing step cards as generation runs

`ad-maker-frontend/src/app/page.tsx`:
- History cards: show amber "Review Prompt" pill when `generationStatus === 'AWAITING_PROMPT'`
- Keep polling for `AWAITING_PROMPT` (non-terminal state)

---

## Key Decisions & Constraints
- **Parallel.ai Extract API** (not Task API) — Extract returns raw content string, GPT does structured analysis
- **MongoDB env var is `MONGO_URI`** — not `MONGODB_URI`
- **Meta is disabled** — ad account banned, publish worker exists but campaign step is hidden from UI
- **gpt-image-2** for images, **fal.ai Seedance 2.0** for video
- **No Apify token yet** — need to get one from apify.com (free tier has $5 credit). Competitor pipeline degrades gracefully if no token.
- Video prompts are UGC-style: shot-by-shot, handheld camera feel, real environments, no CGI/studio look
