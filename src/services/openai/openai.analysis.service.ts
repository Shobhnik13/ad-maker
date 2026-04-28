import OpenAI from 'openai';
import { v4 as uuidv4 } from 'uuid';
import { config } from '../../config/index';
import { logger } from '../../config/logger';
import { ExternalServiceError } from '../../errors/ExternalServiceError';
import type { WebsiteAnalysis, AdCopy, AdFormat, VisualIntelligence } from '../../types/models';
import type { BrandContext } from '../../types/jobs';

const TONE_VISUAL_MAP: Record<string, string> = {
  professional: 'clean corporate aesthetic, sharp focus, neutral tones, confident composition, premium office or studio setting',
  playful: 'vibrant saturated colors, dynamic angles, energetic composition, fun bright atmosphere, lifestyle moments',
  luxury: 'dark moody cinematic lighting, deep shadows, gold or metallic accents, shallow depth of field, editorial fashion style',
  minimalist: 'vast negative space, simple white or cream background, single hero element perfectly centered, muted desaturated palette',
  bold: 'maximum contrast, oversaturated colors, dramatic harsh lighting, strong geometric shapes, graphic composition',
};

async function fetchWebsiteText(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CampfireBot/1.0)' },
    signal: AbortSignal.timeout(15_000),
  });
  const html = await res.text();

  const text = html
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

  return text;
}

function buildAnalysisPrompt(url: string, pageText: string): string {
  return `You are a senior brand strategist, creative director, and visual art director. Your job is to deeply analyze this website and extract precise brand + visual intelligence for generating highly on-brand paid social media ads.

Website URL: ${url}
Website Content:
---
${pageText}
---

Return a JSON object with this EXACT structure (no markdown, no explanation, just valid JSON):
{
  "brand": {
    "name": "exact company name",
    "tagline": "tagline if found, or null",
    "tone": "ONE of: professional, playful, luxury, minimalist, bold — pick what fits the actual brand",
    "primaryColor": "hex color extracted from brand identity, or null"
  },
  "products": [
    {
      "name": "product or service name",
      "description": "specific description of what it is and does",
      "keyFeatures": ["concrete feature 1", "concrete feature 2", "concrete feature 3"],
      "priceRange": "price range if mentioned, or null"
    }
  ],
  "audience": {
    "ageRange": "e.g. 25-45",
    "interests": ["specific interest 1", "specific interest 2", "specific interest 3"],
    "painPoints": ["specific pain point 1", "specific pain point 2"],
    "demographics": ["specific demographic 1", "specific demographic 2"]
  },
  "usps": ["concrete differentiator 1", "concrete differentiator 2", "concrete differentiator 3"],
  "keywords": ["keyword1", "keyword2", "keyword3", "keyword4", "keyword5"],
  "visualIntelligence": {
    "productAppearance": "Precise visual description of the product/service — shape, color, materials, size, packaging, texture. If it's a service, describe the outcome or result visually. Be very specific.",
    "idealScene": "The single most compelling scene for an ad — exactly where is the product, what is happening around it, what time of day, what environment. Be hyper-specific: e.g. 'A sleek black water bottle on a granite gym bench, sweaty dumbbells nearby, morning sunlight cutting through blinds'.",
    "customerProfile": "Visual description of the ideal customer in this ad — age appearance, gender if relevant, style of clothing, activity they are doing, expression on their face, where they are. e.g. 'A 30-year-old woman in athleisure gear, mid-workout in a bright modern gym, confident smile'.",
    "emotionalMood": "The single emotion/feeling the viewer must feel — e.g. 'motivated and energized', 'calm and trusted', 'luxurious aspiration', 'playful joy'. One phrase.",
    "settingKeywords": ["environment keyword 1", "environment keyword 2", "lighting style", "time of day or season"]
  },
  "SINGLE_IMAGE": {
    "headlines": ["h1 max 30 chars", "h2", "h3", "h4", "h5"],
    "descriptions": ["d1 max 90 chars", "d2", "d3"],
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

Rules:
- Headlines: max 30 characters each, punchy and attention-grabbing, specific to this brand
- Descriptions: max 90 characters each, benefit-focused and specific (not generic)
- CTAs: only these values: SHOP_NOW, LEARN_MORE, SIGN_UP, GET_OFFER, CONTACT_US, BOOK_NOW, DOWNLOAD, WATCH_MORE
- visualIntelligence must be hyper-specific to this brand — not generic descriptions that could apply to any company
- If product appearance is unclear from website, make a reasonable inference based on industry/brand tone`;
}

function buildImagePromptRequest(brand: BrandContext, adCopy: { headline: string; description: string }): string {
  const visualStyle = TONE_VISUAL_MAP[brand.tone] ?? TONE_VISUAL_MAP['professional']!;
  const colorInstruction = brand.primaryColor
    ? `Brand primary color: ${brand.primaryColor} — integrate this as a dominant accent in the scene (props, background element, clothing, lighting tint).`
    : '';

  return `You are a world-class commercial photographer and art director. Generate ONE precise DALL-E image prompt for a paid social media ad that EXACTLY matches this brand.

BRAND BRIEF:
Brand: ${brand.name}${brand.tagline ? ` — "${brand.tagline}"` : ''}
Tone & visual style: ${brand.tone} — ${visualStyle}
${colorInstruction}
Primary product/service: ${brand.primaryProduct ?? brand.name}
Product appearance: ${brand.productAppearance ?? 'not specified — infer from brand context'}
Ideal ad scene: ${brand.idealScene ?? 'product in its natural use context'}
Target customer: ${brand.customerProfile ?? 'relevant target audience'}
Emotional mood: ${brand.emotionalMood ?? 'brand-appropriate'}
Setting keywords: ${brand.settingKeywords.length > 0 ? brand.settingKeywords.join(', ') : 'brand-appropriate setting'}
USPs to convey: ${brand.usps.slice(0, 3).join(' | ')}
Ad headline: "${adCopy.headline}"
Ad message: "${adCopy.description}"

PROMPT REQUIREMENTS — write exactly 5-7 sentences covering each of these in order:
1. Subject + composition: exactly what is in the frame and how it is framed (close-up, wide shot, rule of thirds, etc.)
2. Product/subject visual detail: specific colors, materials, textures, shape — must match the product appearance above
3. Scene + environment: hyper-specific setting details matching the ideal ad scene — props, surfaces, background elements
4. Human element (if any): describe the person matching the customer profile, their action, expression, style
5. Lighting: exact lighting setup (e.g. "soft north-facing window light", "golden hour rim light", "studio softbox from upper left")
6. Camera: lens choice, aperture, depth of field, shot angle (e.g. "Sony 85mm f/1.4, shallow depth of field, slight low angle")
7. Color grade + mood: color temperature, saturation, contrast style to match emotional mood and brand color

HARD RULES:
- Absolutely NO text, words, letters, logos, or watermarks in the image
- This must be instantly recognizable as an ad for THIS specific brand, not a generic stock photo
- End the prompt with: "Commercial advertising photography, social media format, 4K, award-winning."

Return ONLY the prompt text. No explanation, no labels, no quotes around it.`;
}

function buildVideoPromptRequest(brand: BrandContext, adCopy: { headline: string; description: string }, duration: number): string {
  const visualStyle = TONE_VISUAL_MAP[brand.tone] ?? TONE_VISUAL_MAP['professional']!;

  return `You are a senior video director and cinematographer. Generate ONE precise video prompt for a ${duration}-second paid social media ad that EXACTLY matches this brand.

BRAND BRIEF:
Brand: ${brand.name}${brand.tagline ? ` — "${brand.tagline}"` : ''}
Tone & visual style: ${brand.tone} — ${visualStyle}
Primary product/service: ${brand.primaryProduct ?? brand.name}
Product appearance: ${brand.productAppearance ?? 'not specified — infer from brand context'}
Ideal scene: ${brand.idealScene ?? 'product in its natural use context'}
Target customer: ${brand.customerProfile ?? 'relevant target audience'}
Emotional mood: ${brand.emotionalMood ?? 'brand-appropriate'}
Setting: ${brand.settingKeywords.length > 0 ? brand.settingKeywords.join(', ') : 'brand-appropriate'}
Ad headline: "${adCopy.headline}"
Ad message: "${adCopy.description}"

Write a shot-by-shot video prompt covering:

OPENING HOOK (0-2s): The attention-grabbing first frame. Describe exact subject, framing, and camera movement. Must stop the scroll.

MIDDLE SHOTS (2-${duration - 2}s): 2-3 shots showing the product in use or the benefit being experienced. For each shot: subject, camera movement (dolly in, pan, rack focus, etc.), action happening.

CLOSING SHOT (last 2s): Clean, memorable final frame. Product or brand moment. Camera settles.

TECHNICAL SPECS: Color grade style, lighting approach, overall pacing (fast-cut/slow/smooth).

RULES:
- No text overlays in the video
- Every shot must feature the product or its direct benefit
- Camera movement must feel intentional and brand-appropriate (luxury = slow dolly, playful = quick handheld, professional = stable tripod)
- Must feel like a real ${duration}-second commercial, not a stock footage reel

Return ONLY the prompt text. No labels, no explanation.`;
}

export class OpenAIAnalysisService {
  private client: OpenAI;

  constructor() {
    this.client = new OpenAI({ apiKey: config.openai.apiKey });
  }

  async analyzeWebsite(url: string): Promise<WebsiteAnalysis> {
    logger.info('Fetching website for analysis', { url });

    let pageText: string;
    try {
      pageText = await fetchWebsiteText(url);
    } catch (err) {
      logger.warn('Could not fetch website, using URL only', { url, err: String(err) });
      pageText = `Website: ${url} (content could not be fetched)`;
    }

    logger.info('Analyzing website with GPT', { url, model: config.openai.analysisModel, chars: pageText.length });

    try {
      const response = await this.client.chat.completions.create({
        model: config.openai.analysisModel,
        messages: [{ role: 'user', content: buildAnalysisPrompt(url, pageText) }],
        temperature: 0.3,
        response_format: { type: 'json_object' },
      });

      const text = response.choices[0]?.message?.content ?? '';
      if (!text) throw new Error('Empty response from GPT');

      const raw = JSON.parse(text) as {
        brand: WebsiteAnalysis['brand'];
        products: WebsiteAnalysis['products'];
        audience: WebsiteAnalysis['audience'];
        usps: string[];
        keywords: string[];
        visualIntelligence?: VisualIntelligence;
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

      return {
        id: uuidv4(),
        url,
        createdAt: new Date().toISOString(),
        brand: raw.brand,
        products: raw.products ?? [],
        audience: raw.audience,
        usps: raw.usps ?? [],
        keywords: raw.keywords ?? [],
        adCopies,
        visualIntelligence: raw.visualIntelligence,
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
      return `${visualStyle} advertisement photograph. ${scene}. ${adCopy.headline}. ${adCopy.description}. Commercial advertising photography, social media format, 4K, award-winning. No text or logos.`;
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
      const visualStyle = TONE_VISUAL_MAP[brand.tone] ?? 'clean professional';
      const scene = brand.idealScene ?? `${brand.primaryProduct ?? brand.name}`;
      return `${duration}-second commercial ad for ${brand.name}. Opening: close-up of ${scene}, slow dolly push-in. Middle: ${brand.customerProfile ?? 'person'} experiencing the product's benefit, smooth tracking shot. Close: clean product moment, camera settles. ${visualStyle}. No text overlays.`;
    }
  }
}

export const openaiAnalysisService = new OpenAIAnalysisService();
