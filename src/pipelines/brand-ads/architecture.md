# Brand Ads Pipeline — Architecture

## The big picture

You point it at a website. It scrapes the site, figures out who the ideal customers are, writes ad copy for each audience, generates portrait ad images, and waits for you to approve which ones go live on Meta.

```
Website URL
    │
    ▼
[ run.ts ]  ──── connects to MongoDB, creates/resumes a BrandAdRun checkpoint
    │
    ├── Step 1 ──► [ analyze.ts ]        scrape + research + GPT-4o analysis
    │                                     → BrandAnalysis saved to MongoDB
    │
    ├── Step 2 ──► [ prompt-builder.ts ] GPT-4o headline writer + image prompt builder
    │                                     → AdConcept[] saved to MongoDB
    │
    ├── Step 3 ──► [ generator.ts ]      gpt-image-2 generates each image
    │                                     → each image URL saved to MongoDB as it completes
    │
    └── DONE ──── status: AWAITING_REVIEW  (pipeline stops here)

                                          ↓  human reviews images via API
                                          ↓
                              POST /api/brand-ads/runs/:runId/approve
                                          ↓
                           [ meta-poster.ts ]  posts approved images to Meta
                                          ↓
                                      status: DONE
```

---

## Step 1 — analyze.ts

**What it does:** Understands the brand and identifies N hyper-specific industries to target.

**Data flow:**

```
URL
 │
 ├──► Firecrawl.scrapeUrl(homepage)
 │       → markdown content + screenshot URL
 │
 ├──► Firecrawl.mapUrl → find sub-pages (pricing, features, customers, etc.)
 │       → scrape up to 4 sub-pages → more markdown + more screenshots
 │
 ├──► Exa query 1: "{url} customers use cases industries testimonials"
 │       → who actually uses this product (site-specific)
 │
 ├──► Exa query 2: "{productCategory} which B2B industries need it most"
 │       → which industries broadly need this type of product
 │
 └──► GPT-4o (gpt-4o, JSON mode, chain-of-thought)
         input:  website markdown + Exa research snippets
         output: BrandAnalysis JSON
```

**Output — BrandAnalysis:**

```typescript
{
  name: string                  // "MoneyPrinter"
  founderOrSubtitle: string     // "by Roger"
  tagline: string               // "Paste your website. Print money."
  primaryColor: string          // "#472918"
  productDescription: string    // what it does and for whom (2 sentences)
  topUSPs: string[]             // 5-6 specific features
  ctaVerb: string               // "Print"
  productCategory: string       // "B2B outreach automation"
  screenshotUrls: string[]      // Firecrawl screenshot URLs (used in Step 3)

  adAngles: AdAngle[]           // one per target industry
}

AdAngle {
  industry: string              // "IT Managed Service Providers"
  badgeText: string             // "FOR IT MSPS"
  imageType: ImageType          // pain_point | outcome | social_proof | feature_highlight | competitor_swap
  buyingSignal: string          // "company's IT person just left" — the trigger moment
  painPoint: string             // exact daily friction this industry faces
  desiredOutcome: string        // what success looks like after using the product
  supportingData: string        // real stat from site if available
}
```

**Saved to MongoDB:** `doc.brandAnalysis = BrandAnalysis`
**Retry:** Firecrawl calls: 3 attempts, 2s backoff. GPT-4o: 3 attempts, 5s backoff.

---

## Step 2 — prompt-builder.ts

**What it does:** For each AdAngle, writes a 2-line ad headline and builds a full image generation prompt.

**Data flow:**

```
BrandAnalysis (from Step 1)
 │
 └── for each AdAngle (sequential, not parallel):
       │
       ├──► GPT-4o (gpt-4o, JSON mode)
       │       input:  brand info + angle details + buying signal + IMAGE_TYPE_RULES
       │       output: { line1, line2, italicWord, cta }
       │       example: line1="Find companies hiring" / line2="for the roles you fill."
       │
       └──► buildImagePrompt()
               input:  brand + angle + copy + adStyle + hasScreenshot (bool)
               output: detailed ~400-word image generation prompt
                       describes exact layout: 4 zones, colors, typography, spacing
```

**Output — AdConcept[]:**

```typescript
AdConcept {
  slug: string          // "01-it-managed-service-prov-pain_point"
  badge: string         // "FOR IT MSPS"
  imageType: ImageType
  headline: string      // "Find companies hiring / for the roles you fill."
  italicWord: string    // "roles"  — rendered in italic + green in the image
  cta: string           // "Print Pipeline →"
  imagePrompt: string   // full image generation prompt sent to gpt-image-2
}
```

**Saved to MongoDB:** `doc.adConcepts = AdConcept[]`
**Why sequential:** Running N GPT-4o calls in parallel triggers rate limits. Sequential = slower but reliable.
**Retry:** 3 attempts, 3s backoff per headline.

**Prompts live in:** `prompts.ts` — `HEADLINE_SYSTEM`, `IMAGE_TYPE_RULES`, `buildImagePrompt()`

---

## Step 3 — generator.ts

**What it does:** Calls gpt-image-2 for each AdConcept and saves the result to storage.

**Data flow:**

```
AdConcept[] (from Step 2)  +  screenshotUrls[] (from Step 1)
 │
 └── for each concept (batches of 3, 1.5s between batches):
       │
       ├── IF screenshots exist:
       │     downloadBuffer(screenshotUrl)
       │     openai.images.edit({ image: screenshot, prompt: imagePrompt, size: "1024x1536" })
       │     → model extracts real logo from screenshot, builds ad around it
       │
       └── IF no screenshots:
             openai.images.generate({ prompt: imagePrompt, size: "1024x1536", quality: "high" })
             → pure generation from the prompt alone
       │
       ├──► saveImage(buffer, "brand-ads/{slug}.png")
       │       → uploads to Cloudflare R2  (or saves to local disk as fallback)
       │       → returns public URL
       │
       └──► onResult(result)   ← called immediately after each image
               → runRepository.saveImageResult(runId, result)
               → writes { slug, url, usedEdit, approved: false } to MongoDB
```

**Output — GenerationResult[]:**

```typescript
GenerationResult {
  slug: string
  success: boolean
  url?: string      // R2 public URL — e.g. "https://pub-xxx.r2.dev/brand-ads/01-....png"
  error?: string    // set if all 3 retries exhausted
  usedEdit: boolean // true = used screenshot source, false = pure generation
}
```

**Saved to MongoDB:** `doc.imageResults[]` — one entry per ad, written as it completes.
**Retry:** Screenshot download: 2 attempts, 1s backoff. Image generation: 3 attempts, 10s backoff.
**Per-ad isolation:** A failure on ad 3 does not stop ads 4-10.

---

## Checkpoint / Resume

Every step's result is saved to MongoDB before the next step starts.
If the process crashes, re-running `npm run brand-ads` on the same day produces the same `runId`
and resumes from where it left off.

```
runId = "{hostname}-{YYYYMMDD}"   e.g. "moneyprinter-me-20260504"
```

| Scenario | What happens on re-run |
|---|---|
| Crash during Firecrawl scrape | Step 1 re-runs from scratch (nothing was saved yet) |
| Crash after Step 1 completes | Step 1 skipped, brand loaded from MongoDB |
| Crash after Step 2 completes | Steps 1+2 skipped, concepts loaded from MongoDB |
| Crash during image generation (5 of 10 done) | Steps 1+2 skipped, only the 5 remaining images generated |
| All images done, never approved | Pick up from AWAITING_REVIEW — just call the approve API |

---

## MongoDB document — BrandAdRun

One document per run. Lives in the `brandadruns` collection.

```
BrandAdRun {
  runId:      "moneyprinter-me-20260504"
  url:        "https://moneyprinter.me"
  numAds:     10
  runStatus:  PENDING | ANALYZING | BUILDING | GENERATING | AWAITING_REVIEW | POSTING | DONE | PARTIAL | FAILED

  steps: {
    analyze:  { status, startedAt, completedAt, error }
    build:    { status, startedAt, completedAt, error }
    generate: { status, startedAt, completedAt, error }
    post:     { status, startedAt, completedAt, error }
  }

  brandAnalysis:  { ...BrandAnalysis }   ← populated after Step 1
  adConcepts:     [ ...AdConcept ]       ← populated after Step 2

  imageResults: [                        ← one entry added per image as it completes
    { slug, url, error, usedEdit, approved }
  ]

  metaResults: [ ...MetaPostResult ]     ← populated after approve API posts to Meta
}
```

---

## Review API — brand-ads.routes.ts

After the CLI finishes, the run sits at `AWAITING_REVIEW`. Three endpoints handle the review flow:

```
GET  /api/brand-ads/runs
     → list all runs with counts (imageCount, successCount, approvedCount)

GET  /api/brand-ads/runs/:runId
     → full run details including imageResults[] with public URLs
     → this is what the frontend reads to show the image grid

POST /api/brand-ads/runs/:runId/approve
     body: { approvedSlugs: ["01-...", "03-..."] }

     1. Sets approved=true on chosen imageResults entries in MongoDB
     2. Loads adConcepts from MongoDB to get headline + CTA per slug
     3. Calls postAdsToMeta() for each approved image
     4. Saves metaResults to MongoDB
     5. Sets runStatus → DONE (or PARTIAL if some Meta posts failed)
```

---

## Meta posting — meta-poster.ts

For each approved image, creates a full Meta ad structure:

```
Image URL (from R2)
 │
 ├──► upload to Meta adimages → get image_hash
 ├──► create Campaign  (OUTCOME_TRAFFIC)
 ├──► create Ad Set    (daily budget, IN geo, ages 22-55)
 ├──► create Creative  (image_hash + headline + LEARN_MORE CTA)
 └──► create Ad        (status: PAUSED by default)
```

Each approved image = one independent Campaign with its own Ad Set and budget.

---

## File map

```
src/pipelines/brand-ads/
  config.ts           ← EDIT THIS: url, numAds, adStyle, Meta settings
  prompts.ts          ← EDIT THIS: GPT system prompts (if you want different copy style)
  run.ts              ← entry point — npm run brand-ads
  analyze.ts          ← Step 1: scrape + research + GPT-4o brand analysis
  prompt-builder.ts   ← Step 2: headline writer + image prompt builder
  generator.ts        ← Step 3: gpt-image-2 image generation
  meta-poster.ts      ← Step 4: Meta Marketing API posting (triggered by approve API)
  run-repository.ts   ← MongoDB operations for checkpoint/resume + approvals
  architecture.md     ← this file

src/models/
  BrandAdRun.ts       ← Mongoose schema for run state

src/routes/
  brand-ads.routes.ts ← GET /runs, GET /runs/:runId, POST /runs/:runId/approve
```

---

## To run for a new website

1. Open `config.ts` — change `url`, `numAds`, optionally `adStyle`
2. Run `npm run brand-ads`
3. When it finishes: `GET /api/brand-ads/runs/:runId` to see generated images
4. `POST /api/brand-ads/runs/:runId/approve` with the slugs you like
