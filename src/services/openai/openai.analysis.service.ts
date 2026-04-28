import OpenAI from 'openai';
import { v4 as uuidv4 } from 'uuid';
import { config } from '../../config/index';
import { logger } from '../../config/logger';
import { ExternalServiceError } from '../../errors/ExternalServiceError';
import { parallelService } from '../parallel/parallel.service';
import type { WebsiteAnalysis, AdCopy, AdFormat, VisualIntelligence } from '../../types/models';
import type { BrandContext } from '../../types/jobs';

// GPT sometimes writes the string "null" instead of JSON null — strip it everywhere
function clean(v: string | null | undefined): string | null {
  if (!v || v === 'null' || v.trim() === '') return null;
  return v.trim();
}
function cleanArr(arr: string[] | null | undefined): string[] {
  return (arr ?? []).filter((v) => v && v !== 'null' && v.trim() !== '');
}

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
  "ugcPotential": "high | medium | low — infer from: presence of customer testimonials, social media mentions (TikTok/Instagram/Reddit), viral product claims, before/after results, relatable everyday use cases, community signals on the page",
  "visualIntelligence": {
    "productAppearance": "hyper-precise visual description of the product — exact colors, materials, shape, size, packaging, texture. If digital/software, describe what the interface, dashboard, or output looks like on screen.",
    "idealScene": "the single most compelling AD SCENE — focused on the PRODUCT or its RESULT as the hero, not the person. Describe what the product looks like in use or as a showcase. e.g. 'A browser extension popup showing two flight prices side by side — $340 crossed out in red, $189 highlighted in green — on a clean laptop screen against a dark background' or 'A matte black supplement bottle on a marble counter, morning light, no person'",
    "customerProfile": "precise visual description of the ideal customer for UGC reaction shots — apparent age, style, clothing, expression, what they are reacting TO. e.g. 'A 28-year-old woman in casual clothes, eyes wide with pleasant surprise, looking at her phone screen showing a deal'",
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
  const competitorSection = brand.competitorInsights
    ? `\nCOMPETITOR INTELLIGENCE:\n${brand.competitorInsights}\nIncorporate what's proven to convert in this niche.\n`
    : '';

  const isDigital =
    [brand.productAppearance, brand.primaryProduct, brand.name]
      .join(' ')
      .toLowerCase()
      .match(/app|extension|software|digital|interface|dashboard|platform|saas|tool|browser/) !== null;

  const productDesc = brand.productAppearance ?? brand.primaryProduct ?? brand.name;
  const mood = brand.emotionalMood ?? 'genuinely pleased';
  const lifestyle = brand.audienceLifestyle ?? 'everyday home or outdoor setting';
  const customer = brand.customerProfile ?? 'a real person in their mid-20s to 40s';

  const ugcFormat = isDigital
    ? `over-the-shoulder view of a phone or laptop screen showing ${productDesc} — screen is the focal point. ${lifestyle}, soft room light or subtle ring light reflection on screen.`
    : `close-up of ${customer}'s hands holding ${productDesc} in a ${lifestyle}. Product is central, clearly visible, fills most of the frame.`;

  return `You are a UGC creative director generating a DALL-E prompt for an authentic user-generated content style ad image.

The result must feel like a REAL PERSON captured a genuine candid moment — not a studio shoot, not a poster, not stock photography.

BRAND BRIEF:
Brand: ${brand.name}${brand.tagline ? ` — "${brand.tagline}"` : ''}
Product: ${brand.primaryProduct ?? brand.name}
Product appearance: ${productDesc}
Emotional mood: ${mood}
Audience lifestyle: ${lifestyle}
USPs: ${brand.usps.slice(0, 3).join(' | ')}
Ad headline: "${adCopy.headline}"
Ad message: "${adCopy.description}"
${competitorSection}
UGC FORMAT: ${ugcFormat}

WRITE ONE DALL-E PROMPT using this emotion-first framework:
[${mood} candid moment] — [real person or hands interacting with ${productDesc}] in [authentic ${isDigital ? 'device/screen' : 'real-world'} environment], shot on iPhone, natural ${isDigital ? 'room light, subtle ring light reflection' : 'window light'}, slight grain, unposed, natural imperfections.

HARD RULES:
- Shot on iPhone aesthetic — slight vignette, natural grain, not overly sharp or perfectly lit
- Candid and unposed — looks like someone grabbed their phone to capture a genuine moment
- NO studio lighting, NO professional photography backdrop, NO stock photo polish
- NO text, words, letters, numbers, logos, or readable signs anywhere in frame
- NO poster layout, NO graphic design elements, NO clean white backgrounds
- Product must be clearly visible and the clear hero of the frame
- Messy or real backgrounds are fine — imperfections add authenticity

Return ONLY the prompt text.`;
}

function buildVideoPromptRequest(brand: BrandContext, adCopy: { headline: string; description: string }, duration: number): string {
  const competitorSection = brand.competitorInsights
    ? `\nCOMPETITOR VIDEO INTELLIGENCE:\n${brand.competitorInsights}\n`
    : '';
  const mid = Math.round(duration * 0.6);

  const isDigital =
    [brand.productAppearance, brand.primaryProduct, brand.name]
      .join(' ')
      .toLowerCase()
      .match(/app|extension|software|digital|interface|dashboard|platform|saas|tool|browser/) !== null;

  const productDesc = brand.productAppearance ?? brand.primaryProduct ?? brand.name;
  const openingFrame = isDigital
    ? `over-the-shoulder close-up of a phone or laptop screen showing ${productDesc}, real room environment`
    : `person's hands holding ${productDesc} in a real everyday setting, natural light`;

  return `You are a UGC video director. Generate ONE Seedance video prompt for a ${duration}-second paid social ad.

The video must feel like AUTHENTIC USER-GENERATED CONTENT — someone genuinely reacting to a real result or discovery. The PRODUCT or its OUTCOME is the visual star, not the person's lifestyle.

OPENING FRAME: ${openingFrame}. The video starts from this exact scene — animate naturally and realistically from it. First motion is a subtle drift or reveal continuing from this frame.

BRAND BRIEF:
Brand: ${brand.name}${brand.tagline ? ` — "${brand.tagline}"` : ''}
Product: ${brand.primaryProduct ?? brand.name}
Product appearance: ${productDesc}
Mood: ${brand.emotionalMood ?? 'excited, authentic'}
Pain points: ${brand.painPoints.slice(0, 2).join(', ')}
Aspirations: ${brand.aspirations.slice(0, 2).join(', ')}
Headline: "${adCopy.headline}"
Message: "${adCopy.description}"
${competitorSection}
UGC RULES:
- Start motion naturally from the opening frame above
- Slight camera shake throughout — one-handed filming style, natural drift
- Real everyday environment, not studio
- Quick cuts every 1-2 seconds — fast pacing
- Opening hook in first 1 second — must stop the scroll cold
- Rack focus from background to product for the money shot reveal
- Emotion is genuine: surprise, excitement, disbelief — NOT calm lifestyle

WRITE SHOT BY SHOT:

SHOT 1 — HOOK (0–2s):
[Continue naturally from opening frame — slight camera drift reveals product dramatically OR person looks up from product directly at camera with strong reaction. Scroll-stopper. No warm-up.]

SHOT 2 — THE PROBLEM (2–${Math.round(mid * 0.5)}s):
[Quick before-state — relatable pain point shown visually. Frustrated look, bad alternative, familiar struggle. Handheld, real setting, fast cut.]

SHOT 3 — PRODUCT/RESULT REVEAL (${Math.round(mid * 0.5)}–${mid}s):
[The product or its outcome shown prominently — close-up of the interface, the result, the output, the transformation. Camera racks focus onto it. This is the money shot — hold it for 1 beat.]

SHOT 4 — REACTION (${mid}–${duration - 2}s):
[Person's raw emotional reaction — joy, disbelief, satisfaction. Quick cuts from multiple angles. The feeling of "I can't believe this works."]

CLOSING (${duration - 2}–${duration}s):
[Person holds up product or points at screen, direct eye contact, natural smile — implied strong recommendation. Camera settles on product.]

TECHNICAL: Handheld camera with slight natural shake, one-handed filming style. Ring light or natural window light. Real room environment. Warm natural color grade. Fast cut rhythm. No text overlays. No studio backdrop.

Return ONLY the shot-by-shot prompt. No labels, no headers.`;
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
        ugcPotential?: string;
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
        clean(raw.socialProof?.rating),
        clean(raw.socialProof?.stats?.[0]),
        clean(raw.socialProof?.testimonialQuotes?.[0]?.slice(0, 80)),
      ].filter(Boolean).join(' · ') || null;

      return {
        id: uuidv4(),
        url,
        createdAt: new Date().toISOString(),
        brand: {
          ...raw.brand,
          name: clean(raw.brand.name) ?? raw.brand.name,
          tagline: clean(raw.brand.tagline),
          primaryColor: clean(raw.brand.primaryColor),
        },
        products: (raw.products ?? []).map((p) => ({
          name: p.name,
          description: p.description,
          keyFeatures: cleanArr(p.keyFeatures),
          priceRange: clean(p.priceRange),
        })),
        audience: {
          ageRange: clean(raw.audience.ageRange),
          interests: cleanArr(raw.audience.interests),
          painPoints: cleanArr(raw.audience.painPoints),
          demographics: cleanArr(raw.audience.demographics),
        },
        usps: cleanArr(raw.usps),
        keywords: cleanArr(raw.keywords),
        adCopies,
        visualIntelligence: raw.visualIntelligence
          ? {
              productAppearance: clean(raw.visualIntelligence.productAppearance),
              idealScene: clean(raw.visualIntelligence.idealScene),
              customerProfile: clean(raw.visualIntelligence.customerProfile),
              emotionalMood: clean(raw.visualIntelligence.emotionalMood),
              settingKeywords: cleanArr(raw.visualIntelligence.settingKeywords),
            }
          : undefined,
        _extended: {
          brandVoice: clean(raw.brand.brandVoice),
          socialProofHighlight: spHighlight,
          ugcPotential: clean(raw.ugcPotential),
          offerMechanics: raw.offerMechanics ?? null,
          emotionalHooks: raw.emotionalHooks
            ? {
                fearTriggers: cleanArr(raw.emotionalHooks.fearTriggers),
                aspirationTriggers: cleanArr(raw.emotionalHooks.aspirationTriggers),
                identityStatements: cleanArr(raw.emotionalHooks.identityStatements),
                outcomeStatements: cleanArr(raw.emotionalHooks.outcomeStatements),
              }
            : null,
          competitorPositioning: raw.competitorPositioning
            ? {
                competitors: cleanArr(raw.competitorPositioning.competitors),
                differentiators: cleanArr(raw.competitorPositioning.differentiators),
                targetedComparisons: cleanArr(raw.competitorPositioning.targetedComparisons),
              }
            : null,
          audienceLifestyle: clean(raw.audience.lifestyle),
          audienceAspirations: cleanArr(raw.audience.aspirations),
          audienceObjestions: cleanArr(raw.audience.objections),
          productVisualAppearance: clean(raw.products[0]?.visualAppearance),
          productGuarantee: clean(raw.products[0]?.guarantee),
          ctaLanguage: cleanArr(raw.ctaLanguage),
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
