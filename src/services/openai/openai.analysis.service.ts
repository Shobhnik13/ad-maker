import OpenAI from 'openai';
import { v4 as uuidv4 } from 'uuid';
import { config } from '../../config/index';
import { logger } from '../../config/logger';
import { ExternalServiceError } from '../../errors/ExternalServiceError';
import { parallelService } from '../parallel/parallel.service';
import type { WebsiteAnalysis, AdCopy, AdFormat, VisualIntelligence } from '../../types/models';
import type { BrandContext } from '../../types/jobs';

const TONE_VISUAL_MAP: Record<string, string> = {
  professional: 'clean corporate aesthetic, sharp focus, neutral tones, confident composition, premium office or studio setting',
  playful: 'vibrant saturated colors, dynamic angles, energetic composition, fun bright atmosphere, lifestyle moments',
  luxury: 'dark moody cinematic lighting, deep shadows, gold or metallic accents, shallow depth of field, editorial fashion style',
  minimalist: 'vast negative space, simple white or cream background, single hero element perfectly centered, muted desaturated palette',
  bold: 'maximum contrast, oversaturated colors, dramatic harsh lighting, strong geometric shapes, graphic composition',
};

// Fallback HTML fetch if Parallel.ai is not configured or fails
async function fetchWebsiteText(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CampfireBot/1.0)' },
    signal: AbortSignal.timeout(15_000),
  });
  const html = await res.text();
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 14_000);
}

async function getPageContent(url: string): Promise<{ content: string; source: 'parallel' | 'html' }> {
  // Try Parallel.ai first — much richer content (handles JS-rendered pages, clean markdown)
  if (config.parallel.apiKey) {
    try {
      const content = await parallelService.extractWebsite(url);
      return { content, source: 'parallel' };
    } catch (err) {
      logger.warn('Parallel.ai extraction failed, falling back to HTML fetch', { url, err: String(err) });
    }
  }

  // Fallback: raw HTML strip
  try {
    const content = await fetchWebsiteText(url);
    return { content, source: 'html' };
  } catch (err) {
    logger.warn('HTML fetch also failed, using URL only', { url, err: String(err) });
    return { content: `Website: ${url} (content could not be fetched)`, source: 'html' };
  }
}

function buildAnalysisPrompt(url: string, pageContent: string, contentSource: 'parallel' | 'html'): string {
  const contentNote = contentSource === 'parallel'
    ? 'Content extracted by Parallel.ai (clean markdown, JS-rendered content included):'
    : 'Content extracted via HTML parsing (may be incomplete for JS-heavy sites):';

  return `You are a senior brand strategist, creative director, visual art director, and consumer psychologist.
Your task: perform a deep, exhaustive analysis of this brand's website content and extract structured intelligence
that will be used to generate highly converting, brand-authentic paid social media ads — both image and video.

This analysis must be thorough. Do not guess or invent details — only extract what is genuinely present in the content.
If something is not mentioned, use null or an empty array.

Website URL: ${url}
${contentNote}
---
${pageContent}
---

Return a JSON object with this EXACT structure (no markdown, no explanation, just valid JSON):
{
  "brand": {
    "name": "exact company name as it appears on the site",
    "tagline": "exact tagline or slogan, null if none",
    "tone": "ONE of: professional, playful, luxury, minimalist, bold",
    "primaryColor": "hex color from brand palette, null if not determinable",
    "brandVoice": "2-3 sentences describing how the brand writes and speaks — vocabulary, sentence length, formality, personality",
    "brandStory": "founding narrative or mission statement if present, null otherwise"
  },
  "products": [
    {
      "name": "exact product/service name",
      "description": "full description as described on site",
      "keyFeatures": ["specific feature 1", "specific feature 2", "specific feature 3"],
      "benefits": ["outcome/benefit 1", "outcome/benefit 2"],
      "priceRange": "exact price or range if mentioned, null otherwise",
      "guarantee": "exact guarantee or return policy language if mentioned",
      "visualAppearance": "precise physical description: exact colors, shape, material, texture, size, packaging style"
    }
  ],
  "audience": {
    "ageRange": "e.g. 25-45 or null",
    "gender": "male | female | all | null",
    "interests": ["specific interest 1", "specific interest 2", "specific interest 3"],
    "painPoints": ["specific pain point 1 as stated on site", "specific pain 2"],
    "aspirations": ["what they want to achieve or become", "aspiration 2"],
    "demographics": ["specific demographic 1", "specific demographic 2"],
    "lifestyle": "description of their daily life, habits, context where product fits in",
    "objections": ["objection the brand preemptively addresses 1", "objection 2"]
  },
  "usps": ["exact unique selling proposition 1 from the site", "usp2", "usp3"],
  "socialProof": {
    "testimonialQuotes": ["exact customer quote 1", "exact quote 2"],
    "stats": ["e.g. '10,000+ happy customers'", "stat 2"],
    "pressLogos": ["publication name 1", "publication 2"],
    "rating": "e.g. '4.9/5 stars' or null"
  },
  "offerMechanics": {
    "hasDiscount": true,
    "discountDetails": "e.g. '20% off first order' or null",
    "hasGuarantee": true,
    "guaranteeDetails": "e.g. '30-day money back, no questions asked' or null",
    "hasFreeShipping": false,
    "freeShippingThreshold": "e.g. 'orders over $50' or null",
    "urgencyLanguage": ["exact urgency copy found e.g. 'Limited stock'", "urgency 2"]
  },
  "emotionalHooks": {
    "fearTriggers": ["specific fear addressed e.g. 'losing confidence'", "fear 2"],
    "aspirationTriggers": ["transformation promised e.g. 'feel 10 years younger'", "aspiration 2"],
    "identityStatements": ["identity copy e.g. 'for people who refuse to settle'", "identity 2"],
    "outcomeStatements": ["result promised e.g. 'visible results in 7 days'", "outcome 2"]
  },
  "keywords": ["keyword1", "keyword2", "keyword3", "keyword4", "keyword5"],
  "visualIntelligence": {
    "productAppearance": "hyper-precise visual description of the product — exact colors, materials, shape, size, packaging, texture. If service, describe what the outcome/result looks like visually.",
    "idealScene": "the single most compelling scene for an ad — exactly where is the product, what is happening, time of day, environment. Be extremely specific, not generic. e.g. 'A matte black supplement bottle on a marble bathroom counter at 7am, condensation on a water glass nearby, morning light cutting through blinds'",
    "customerProfile": "precise visual description of the ideal customer in the ad — apparent age, style, clothing, activity, facial expression, where they are. e.g. 'A 28-year-old woman in oversized cream knitwear, messy bun, sitting cross-legged on a cream linen sofa, laptop open, relaxed expression'",
    "emotionalMood": "the single emotional state the viewer should feel — one precise phrase. e.g. 'quietly confident and in control'",
    "settingKeywords": ["specific environment", "lighting style", "time of day", "texture/material in scene"]
  },
  "competitorPositioning": {
    "competitors": ["competitor name mentioned or implied", "competitor 2"],
    "differentiators": ["how they say they are different from competitors"],
    "targetedComparisons": ["any 'unlike X' or 'better than X' statements"]
  },
  "ctaLanguage": ["exact CTA copy found on site e.g. 'Shop Now'", "CTA 2", "CTA 3"],
  "SINGLE_IMAGE": {
    "headlines": ["h1 max 30 chars", "h2", "h3", "h4", "h5"],
    "descriptions": ["d1 max 90 chars, benefit-specific to THIS brand", "d2", "d3"],
    "ctas": ["SHOP_NOW"],
    "hashtags": ["#tag1", "#tag2", "#tag3"]
  },
  "VIDEO": {
    "headlines": ["h1 max 30 chars", "h2", "h3", "h4", "h5"],
    "descriptions": ["d1 max 90 chars", "d2", "d3"],
    "ctas": ["WATCH_MORE"],
    "hashtags": ["#tag1", "#tag2", "#tag3"]
  }
}

RULES:
- Headlines: max 30 characters each — punchy, specific to THIS brand (not generic)
- Descriptions: max 90 characters each — lead with a specific benefit or outcome
- CTAs: only: SHOP_NOW, LEARN_MORE, SIGN_UP, GET_OFFER, CONTACT_US, BOOK_NOW, DOWNLOAD, WATCH_MORE
- ALL visualIntelligence fields must be hyper-specific — if it could apply to any brand, rewrite it
- socialProof: use exact quotes from the page, do not paraphrase
- offerMechanics: use exact language from the page where possible
- emotionalHooks: extract actual copy from the page, not invented examples`;
}

function buildImagePromptRequest(brand: BrandContext, adCopy: { headline: string; description: string }): string {
  const visualStyle = TONE_VISUAL_MAP[brand.tone] ?? TONE_VISUAL_MAP['professional']!;
  const colorInstruction = brand.primaryColor
    ? `Brand primary color: ${brand.primaryColor} — integrate as a dominant accent (props, background element, clothing accent, lighting tint).`
    : '';
  const competitorSection = brand.competitorInsights
    ? `\nCOMPETITOR INTELLIGENCE (what's working in this niche):\n${brand.competitorInsights}\nIncorporate these proven patterns into the visual concept.\n`
    : '';

  return `You are a world-class commercial photographer and art director creating a DALL-E image prompt for a paid social ad.

BRAND BRIEF:
Brand: ${brand.name}${brand.tagline ? ` — "${brand.tagline}"` : ''}
Brand voice: ${brand.brandVoice ?? brand.tone}
Tone & visual style: ${brand.tone} — ${visualStyle}
${colorInstruction}
Product: ${brand.primaryProduct ?? brand.name}
Product appearance: ${brand.productAppearance ?? 'not specified — infer from brand context'}
Ideal ad scene: ${brand.idealScene ?? 'product in its natural use context'}
Customer profile: ${brand.customerProfile ?? 'target audience'}
Emotional mood: ${brand.emotionalMood ?? 'brand-appropriate'}
Setting: ${brand.settingKeywords.length > 0 ? brand.settingKeywords.join(', ') : 'brand-appropriate'}
USPs: ${brand.usps.slice(0, 3).join(' | ')}
Social proof: ${brand.socialProofHighlight ?? 'not specified'}
Ad headline: "${adCopy.headline}"
Ad message: "${adCopy.description}"
${competitorSection}
WRITE ONE DALL-E PROMPT — exactly 6-8 sentences in this order:

1. SUBJECT + FRAMING: Exact subject, composition rule, framing (close-up / medium / wide), position in frame
2. PRODUCT DETAIL: Precise visual description matching product appearance — color, material, texture, finish
3. SCENE + ENVIRONMENT: Hyper-specific setting matching idealScene — surfaces, props, background depth, negative space
4. HUMAN ELEMENT: Person matching customer profile — clothing, pose, expression, skin, hair, what they're doing (or omit if product-only)
5. LIGHTING: Exact lighting setup — direction, quality, source (window / reflector / ring / strobe), shadows
6. CAMERA: Lens, aperture, depth of field, angle, any camera movement implied in still
7. COLOR GRADE: Tone, saturation, contrast, temperature to match emotional mood and brand color
8. QUALITY TAG: End with "Commercial advertising photography, social media format, 4K, ultra-sharp, award-winning."

HARD RULES:
- NO text, words, letters, numbers, logos, watermarks, or signs in the image
- This image must be instantly identifiable as an ad for THIS specific brand
- Do not write generic descriptions that could apply to any company
Return ONLY the prompt text.`;
}

function buildVideoPromptRequest(brand: BrandContext, adCopy: { headline: string; description: string }, duration: number): string {
  const visualStyle = TONE_VISUAL_MAP[brand.tone] ?? TONE_VISUAL_MAP['professional']!;
  const competitorSection = brand.competitorInsights
    ? `\nCOMPETITOR VIDEO INTELLIGENCE:\n${brand.competitorInsights}\n`
    : '';
  const mid = Math.round(duration * 0.6);

  return `You are a UGC video director and cinematographer. Generate ONE Seedance video prompt for a ${duration}-second paid social ad.

BRAND BRIEF:
Brand: ${brand.name}${brand.tagline ? ` — "${brand.tagline}"` : ''}
Tone: ${brand.tone} — ${visualStyle}
Product: ${brand.primaryProduct ?? brand.name}
Product appearance: ${brand.productAppearance ?? 'infer from brand context'}
Scene: ${brand.idealScene ?? 'product in natural use context'}
Customer: ${brand.customerProfile ?? 'target audience'}
Mood: ${brand.emotionalMood ?? 'authentic, real'}
Headline: "${adCopy.headline}"
Message: "${adCopy.description}"
${competitorSection}
UGC STYLE REQUIREMENTS:
- Camera: handheld, slight natural movement — NOT locked-off tripod studio
- Setting: real-life environment — kitchen, bathroom, outdoors, gym, bedroom — NOT white studio
- Person: matches customer profile exactly — casual clothing, natural makeup, authentic expression
- Lighting: natural window light OR ring light — NOT professional softboxes or studio strobes
- Pacing: quick cuts every 1-2 seconds
- Opening hook: person speaks directly to camera OR product shown in real hands within 1 second
- Authenticity: slightly imperfect — real life, not a TV commercial

WRITE SHOT BY SHOT:

SHOT 1 — HOOK (0–2s):
[Exact action + camera position + environment. Must stop the scroll. Person speaks hook line or product appears dramatically in hand.]

SHOT 2 — PROBLEM/SETUP (2–${Math.round(mid * 0.5)}s):
[Pain point or before-state shown. Handheld follow. What is the person experiencing?]

SHOT 3 — PRODUCT MOMENT (${Math.round(mid * 0.5)}–${mid}s):
[Product introduced in natural context. Close-up in hand, real environment. Camera racks focus to product.]

SHOT 4 — BENEFIT/RESULT (${mid}–${duration - 2}s):
[Outcome or transformation shown. Person's reaction. Real emotion. Quick cuts of result.]

CLOSING SHOT (${duration - 2}–${duration}s):
[Product on surface or in hand. Camera settles. Clean brand moment.]

TECHNICAL: ${visualStyle}. Natural color grade, slightly warm. Fast-paced editing rhythm. No text overlays. No logos.

Return ONLY the shot-by-shot prompt text. No labels, no headers.`;
}

export class OpenAIAnalysisService {
  private client: OpenAI;

  constructor() {
    this.client = new OpenAI({ apiKey: config.openai.apiKey });
  }

  async analyzeWebsite(url: string): Promise<WebsiteAnalysis> {
    const { content: pageContent, source } = await getPageContent(url);

    logger.info('Analyzing website with GPT', {
      url,
      model: config.openai.analysisModel,
      chars: pageContent.length,
      contentSource: source,
    });

    try {
      const response = await this.client.chat.completions.create({
        model: config.openai.analysisModel,
        messages: [{ role: 'user', content: buildAnalysisPrompt(url, pageContent, source) }],
        temperature: 0.2,
        response_format: { type: 'json_object' },
      });

      const text = response.choices[0]?.message?.content ?? '';
      if (!text) throw new Error('Empty response from GPT');

      const raw = JSON.parse(text) as {
        brand: WebsiteAnalysis['brand'] & { brandVoice?: string; brandStory?: string };
        products: (WebsiteAnalysis['products'][number] & { benefits?: string[]; guarantee?: string; visualAppearance?: string })[];
        audience: WebsiteAnalysis['audience'] & { aspirations?: string[]; lifestyle?: string; objections?: string[] };
        usps: string[];
        socialProof?: { testimonialQuotes?: string[]; stats?: string[]; pressLogos?: string[]; rating?: string };
        offerMechanics?: { hasDiscount?: boolean; discountDetails?: string; hasGuarantee?: boolean; guaranteeDetails?: string; hasFreeShipping?: boolean; freeShippingThreshold?: string; urgencyLanguage?: string[] };
        emotionalHooks?: { fearTriggers?: string[]; aspirationTriggers?: string[]; identityStatements?: string[]; outcomeStatements?: string[] };
        keywords: string[];
        visualIntelligence?: VisualIntelligence;
        competitorPositioning?: { competitors?: string[]; differentiators?: string[]; targetedComparisons?: string[] };
        ctaLanguage?: string[];
        SINGLE_IMAGE: { headlines: string[]; descriptions: string[]; ctas: string[]; hashtags: string[] };
        VIDEO: { headlines: string[]; descriptions: string[]; ctas: string[]; hashtags: string[] };
      };

      const adCopies: AdCopy[] = (['SINGLE_IMAGE', 'VIDEO'] as AdFormat[]).map((format) => {
        const copy = raw[format] ?? {};
        return {
          format,
          headlines: (copy.headlines ?? []).slice(0, 5),
          descriptions: (copy.descriptions ?? []).slice(0, 3),
          ctas: (copy.ctas as AdCopy['ctas']) ?? ['LEARN_MORE'],
          hashtags: (copy.hashtags ?? []).slice(0, 5),
        };
      });

      // Flatten social proof into a highlight string for use in image prompts
      const spHighlight = [
        raw.socialProof?.rating,
        raw.socialProof?.stats?.[0],
        raw.socialProof?.testimonialQuotes?.[0]?.slice(0, 80),
      ].filter(Boolean).join(' · ') || null;

      return {
        id: uuidv4(),
        url,
        createdAt: new Date().toISOString(),
        brand: raw.brand,
        products: (raw.products ?? []).map((p) => ({
          name: p.name,
          description: p.description,
          keyFeatures: p.keyFeatures ?? [],
          priceRange: p.priceRange ?? null,
        })),
        audience: {
          ageRange: raw.audience.ageRange,
          interests: raw.audience.interests ?? [],
          painPoints: raw.audience.painPoints ?? [],
          demographics: raw.audience.demographics ?? [],
        },
        usps: raw.usps ?? [],
        keywords: raw.keywords ?? [],
        adCopies,
        visualIntelligence: raw.visualIntelligence,
        // Extended fields stored in the raw analysis for use in BrandContext
        _extended: {
          brandVoice: raw.brand.brandVoice ?? null,
          socialProofHighlight: spHighlight,
          ugcPotential: null, // enriched later from competitor data
          offerMechanics: raw.offerMechanics ?? null,
          emotionalHooks: raw.emotionalHooks ?? null,
          competitorPositioning: raw.competitorPositioning ?? null,
          audienceLifestyle: raw.audience.lifestyle ?? null,
          audienceAspirations: raw.audience.aspirations ?? [],
          audienceObjestions: raw.audience.objections ?? [],
          productVisualAppearance: raw.products[0]?.visualAppearance ?? null,
          productGuarantee: raw.products[0]?.guarantee ?? null,
          ctaLanguage: raw.ctaLanguage ?? [],
        },
      };
    } catch (err) {
      logger.error('GPT website analysis failed', { url, err: String(err) });
      throw new ExternalServiceError('OpenAI', 'Website analysis failed', {
        cause: err instanceof Error ? err : new Error(String(err)),
      });
    }
  }

  async generateImagePrompt(brand: BrandContext, adCopy: { headline: string; description: string }): Promise<string> {
    try {
      const response = await this.client.chat.completions.create({
        model: config.openai.analysisModel,
        messages: [{ role: 'user', content: buildImagePromptRequest(brand, adCopy) }],
        temperature: 0.6,
      });
      const text = response.choices[0]?.message?.content?.trim() ?? '';
      if (!text) throw new Error('Empty response');
      logger.info('GPT image prompt generated', { brand: brand.name, preview: text.slice(0, 100) });
      return text;
    } catch (err) {
      logger.warn('GPT image prompt failed, using fallback', { err: String(err) });
      const visualStyle = TONE_VISUAL_MAP[brand.tone] ?? 'clean professional';
      const scene = brand.idealScene ?? `${brand.primaryProduct ?? brand.name} in use`;
      return `${visualStyle} advertisement photograph. ${scene}. ${adCopy.headline}. Commercial advertising photography, social media format, 4K. No text or logos.`;
    }
  }

  async generateVideoPrompt(brand: BrandContext, adCopy: { headline: string; description: string }, duration: number): Promise<string> {
    try {
      const response = await this.client.chat.completions.create({
        model: config.openai.analysisModel,
        messages: [{ role: 'user', content: buildVideoPromptRequest(brand, adCopy, duration) }],
        temperature: 0.6,
      });
      const text = response.choices[0]?.message?.content?.trim() ?? '';
      if (!text) throw new Error('Empty response');
      logger.info('GPT video prompt generated', { brand: brand.name, preview: text.slice(0, 100) });
      return text;
    } catch (err) {
      logger.warn('GPT video prompt failed, using fallback', { err: String(err) });
      return `${duration}-second UGC-style ad for ${brand.name}. Handheld camera. Person holds ${brand.primaryProduct ?? 'product'} directly to camera — opening hook. Real home environment, natural window light. Quick cuts showing product benefit. Closes on product in hand, authentic smile. No text overlays.`;
    }
  }
}

export const openaiAnalysisService = new OpenAIAnalysisService();
