# Ad Pipeline Research

## Problem Statement
Current Seedance pipeline generates cinematic scene videos — not the talking-head TikTok/UGC creator style that performs on Meta. Real UGC ads have: a person looking at camera delivering a script, word-by-word captions popping in, real environment, fast cuts. The companies doing this well (Creatify, Arcads, HeyGen) all use the same stack: Script (GPT) → AI Avatar → Captions burned in.

---

## What Makes UGC Ads Perform on Meta (Research)

### Hook-Hold-Reward Model
- First 2 seconds decide everything — if the hook isn't immediately clear, user moves on
- UGC-style outperforms studio content by **35%** on CTR
- Top DTC brands report **4–6x ROAS** pairing UGC with retargeting
- 85%+ of Meta video is watched muted — captions are mandatory, not optional
- Creative fatigue hits in **14–18 days** — need constant hook rotation

### 5 Hook Archetypes That Perform (in order of conversion)
1. **Problem-agitation** — "Are you tired of..."
2. **Curiosity** — "Nobody talks about this but..."
3. **Social proof** — "10,000 people switched to..."
4. **Contrarian** — "Stop doing [common advice]..."
5. **Direct benefit** — "Get [result] in [timeframe]..."

### 3-Layer UGC Framework (4.7x ROAS Study)
```
Layer 1 — Hook Testing (40% budget, 48-72h):
  Target: 30%+ hook rate before scaling
  Script: "[0-3s] If you are still [FRUSTRATING APPROACH], stop.
           [3-8s] I wasted [TIME/MONEY] before discovering [INSIGHT]."

Layer 2 — Message Validation (35% budget, 5-7 days):
  Optimize for CPA and ROAS, not engagement
  Script: "[Winning hook] [8-15s] This changed everything: [SPECIFIC FEATURE].
           [15-25s] [Show feature/explain benefit].
           [25-30s] Link below to see how it works."

Layer 3 — Scale Optimization (25% budget, 7-10 day rotation):
  Variations: different presenter, same script / same hook, different visuals
```

### High-Performing Creative Types (vs. baseline)
| Type | Performance Lift |
|------|-----------------|
| Before/After | +40% conversion |
| Social Proof Montage | +33% CTR |
| Comparison Ads | +31% CTR |
| UGC Testimonials | +35% CTR |
| Founder Stories | +28% engagement |
| Face-to-Camera | +25% conversion |
| Product Demos | +22% conversion |

### Technical Format Requirements (Meta 2026)
- **9:16** for Reels/Stories (mandatory vertical)
- **4:5** for Feed (15% better than square)
- **10–45 seconds** optimal length
- Captions mandatory (85%+ watch muted)
- Kill ads under 25% hook rate at 48 hours
- Test 5–10 variations per campaign minimum

### Winning Script Template (Skeptic Arc)
```
[0-3s]   "I was skeptical until someone forced me to try this."
[3-10s]  "Previous solutions failed, so when [friend/ad] recommended
          [PRODUCT], I thought fine."
[10-20s] "Then [SPECIFIC RESULT]."
[20-25s] [Show proof]
[25-30s] "Now I tell everyone about it."
```

---

## UGC Prompting Guide (adlibrary.com)

### Core Principle
"Describe a real moment, not a photoshoot." Authenticity > perfection.

### Essential Modifiers
- `shot on iPhone` / smartphone camera language
- `candid` / `unposed` / `caught mid-action`
- `natural imperfections` / `slight grain`
- `casual home environment`
- `available light` / `window light`

### Emotion-First Framework
`[Emotion] + [Person] + [Product interaction] + [Environment] + [Camera details]`

### Negative Prompts (what to exclude)
`studio lighting, professional photography, stock photo, model, perfect skin, heavy makeup, perfect composition, centered framing, staged, commercial, advertisement`

### Platform Formats
- **TikTok**: 9:16 selfie angle, ring light reflections, front-facing, Gen Z aesthetic
- **Instagram**: warm color grading, golden hour, 4:5
- **YouTube**: talking head 16:9, clean background, knowledgeable expression

---

## AI Tool Landscape

### Tools That Do This (Competitors)
| Tool | Strength | Cost | API? |
|------|----------|------|------|
| **Arcads** | Best realistic AI actors (motion-capture, raised $16M Dec 2025) | ~$0.50/video at scale | Yes |
| **HeyGen** | 1100+ avatars, 175 languages, Avatar IV tech | ~$0.17–0.83/10s | Yes |
| **Creatify** | Highest volume, ad-science, hook testing, 1500+ avatars | $39/month | Yes |
| **Argil** | Avatar cloning for founders/experts | Variable | Yes |

All of them: Script → Avatar talking head → Captions → Done.

---

## API Research

### HeyGen Image-to-Video (`POST /v3/videos`, `type: "image"`)

**What it does:** Animates any person photo into a lip-synced talking video from a script. No avatar catalog needed — the image IS the avatar.

**Endpoint:** `POST https://api.heygen.com/v3/videos`

**Required params:**
```json
{
  "type": "image",
  "image": { "type": "url", "url": "https://..." },
  "voice_id": "voice_id_from_GET_/v3/voices",
  "script": "Word for word what the person says"
}
```

**Optional params:**
| Param | Values |
|-------|--------|
| `resolution` | `4k`, `1080p`, `720p` |
| `aspect_ratio` | `16:9` or `9:16` ✓ |
| `remove_background` | boolean |
| `background` | solid color or image |
| `voice_settings` | `speed` (0.5–1.5), `pitch` (-50 to +50), `locale` |
| `callback_url` | webhook when done |

**Flow:** Submit → get `video_id` → poll `GET /v3/videos/{video_id}` every ~10s → `completed` status → download `video_url`

**Status values:** `pending` → `processing` → `completed` / `failed`

**Limitations:**
- No motion prompts (just lip sync + face animation)
- No expressiveness controls
- One image per request (not reusable like saved avatars)

---

### HeyGen Avatar Video (`POST /v3/videos`, `type: "avatar"`)

**What it does:** Generates a talking head video from HeyGen's avatar library or a custom Digital Twin clone.

**Same endpoint, different `type`:**
```json
{
  "type": "avatar",
  "avatar_id": "avatar_id_from_GET_/v3/avatars",
  "voice_id": "...",
  "script": "..."
}
```

Same optional params as image-to-video. Same polling flow.

**Limitation:** No built-in caption support — requires fal-ai/auto-caption post-processing.

---

### fal-ai/auto-caption

**What it does:** Burns word-synced captions directly into the video from the audio track. Hardcoded (cannot be turned off by viewer).

**Model ID:** `fal-ai/auto-caption`

**Input:**
| Param | Type | Default | Notes |
|-------|------|---------|-------|
| `video_url` | string | required | Max 400MB, mp4/mov/webm |
| `txt_color` | string | `"white"` | RGB, name, or hex |
| `txt_font` | string | `"Standard"` | Arial, Garamond, Times New Roman, Georgia, or .ttf URL |
| `font_size` | integer | `24` | pixels |
| `stroke_width` | integer | `1` | text outline thickness |
| `left_align` | string/float | `"center"` | `left`, `center`, `right`, or 0.0–1.0 |
| `top_align` | string/float | `"center"` | `top`, `center`, `bottom`, or 0.0–1.0 |
| `refresh_interval` | float | `1.5` | seconds captions stay visible (0.5–3) |

**Output:** `video_url` — new mp4 with captions burned in

**Cost:** **$0.10 flat per video**

**Same fal.ai credentials** — no new API key needed.

---

## Cost Comparison

### Seedance Pricing (fal.ai, 720p)
- Standard: **$0.161/second**
- Fast: **$0.074/second**

### HeyGen Pricing (2026)
- Standard avatars: **$1.00/minute = $0.0167/second**
- Avatar IV (best quality): **$4.00–5.00/minute = $0.067–0.083/second**

### gpt-image-2 (high quality, 1024x1536)
- **~$0.08/image**

### GPT-4o-mini (analysis + prompts)
- **~$0.007 total per campaign** (negligible)

---

### Pipeline Cost Breakdown

#### Current Pipeline (10s video, 720p, 3 images)
| Step | Cost |
|------|------|
| GPT analysis + prompts | ~$0.007 |
| 3× gpt-image-2 portrait high quality | ~$0.24 |
| Seedance I2V 10s @ $0.161/s | ~$1.61 |
| **Total** | **~$1.86/campaign** |

#### Option A — Add captions only (keep Seedance)
| Step | Cost |
|------|------|
| Current pipeline | ~$1.86 |
| fal-ai/auto-caption | +$0.10 |
| **Total** | **~$1.96/campaign** |

Pros: 1 day to implement, no new API key. Cons: still a Seedance scene video, no talking head.

#### Option B — HeyGen I2V + captions (recommended)
| Step | Cost |
|------|------|
| GPT analysis + script + prompts | ~$0.01 |
| 3× gpt-image-2 portrait high quality | ~$0.24 |
| HeyGen Image-to-Video 10s standard | ~$0.17 |
| fal-ai/auto-caption | $0.10 |
| **Total (standard)** | **~$0.52/campaign** |
| HeyGen Avatar IV instead | ~$0.83 |
| **Total (Avatar IV)** | **~$1.18/campaign** |

**Saves ~$1.34/campaign vs current pipeline AND produces better output.**

#### Option C — HeyGen Avatar (catalog) + captions
Same cost as Option B but uses a pre-made avatar instead of the generated UGC image. Less brand-specific but consistent character across campaigns.

---

## Recommended Pipeline (Option B)

```
URL
 └─► Website Analysis (GPT-4o-mini)
      └─► Brand Context built
           ├─► Image Prompt (GPT) → gpt-image-2 → UGC hero image (portrait, high quality)
           │    └─► HeyGen Image-to-Video (image + script + voice) → raw video
           │         └─► fal-ai/auto-caption → final video with captions
           └─► Ad Script (GPT, word-for-word dialogue) ──────────────┘
                    ↑ feeds both HeyGen script AND captions
```

### Why `type: "image"` over `type: "avatar"`
- Already generating a brand-specific UGC image (person holding product, real setting)
- Feed that image to HeyGen → it animates the exact face in that image to lip-sync the script
- Keeps the UGC aesthetic (real image, real person, real setting) AND adds talking head delivery
- No need to pick from a generic avatar catalog — the generated image IS the avatar
- More authentic, more brand-specific

### Script Generation (new GPT step)
The script becomes a first-class output — not a Seedance direction prompt, but actual word-for-word dialogue:

```
Hook (0–2s): "Wait — I wasn't expecting this at all."
Problem (2–5s): "I've been dealing with [pain point] for months, tried everything."  
Reveal (5–8s): "Then I found [product] and honestly? Look at this."
Proof (8–9s): "[Specific result] — I'm not even joking."
CTA (9–10s): "Link's in the bio. Thank me later."
```

GPT writes this per-brand using the full brand context (pain points, aspirations, USPs, tone). HeyGen lip-syncs it. fal-ai captions it.

### New services needed
- **HeyGen API key** — pay-as-you-go, no subscription needed
- fal-ai/auto-caption — already on existing fal.ai account

---

## Implementation Plan (when ready to build)

1. `openai.analysis.service.ts` — add `generateAdScript()` method: outputs word-for-word UGC script with 5 hook variants
2. `src/services/heygen/heygen.video.service.ts` — new service: `submitImageToVideoJob(imageUrl, script, voiceId, options)` + polling
3. `src/config/index.ts` — add `heygen.apiKey` + `heygen.defaultVoiceId`
4. `src/queues/workers/image.worker.ts` — after image save, submit to HeyGen instead of video queue (or as new step)
5. `src/services/fal/fal.caption.service.ts` — new service: `addCaptions(videoUrl, style)` wrapping fal-ai/auto-caption
6. `src/queues/workers/video.worker.ts` — after HeyGen video complete, pipe through caption service
7. `src/models/Launch.ts` + `launch.repository.ts` — store `adScript`, `selectedVoiceId`, `captionStyle`
