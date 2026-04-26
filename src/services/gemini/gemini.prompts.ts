import type { AdFormat } from '../../types/models';
import type { BrandContext } from '../../types/jobs';

export function websiteAnalysisPrompt(url: string): string {
  return `Analyze the website at ${url} and extract the following information as JSON.

Return a JSON object with this exact structure:
{
  "brand": {
    "name": "company name",
    "tagline": "tagline or null",
    "tone": one of: "professional", "playful", "luxury", "minimalist", "bold",
    "primaryColor": "hex color or null"
  },
  "products": [
    {
      "name": "product/service name",
      "description": "brief description",
      "keyFeatures": ["feature1", "feature2"],
      "priceRange": "price range or null"
    }
  ],
  "audience": {
    "ageRange": "e.g. 25-45 or null",
    "interests": ["interest1", "interest2"],
    "painPoints": ["pain1", "pain2"],
    "demographics": ["demographic1"]
  },
  "usps": ["unique selling proposition 1", "usp2"],
  "keywords": ["keyword1", "keyword2", "keyword3"]
}

Focus on what makes this business unique and what would resonate with their target audience in advertising.
Return ONLY valid JSON, no markdown, no explanation.`;
}

export function adCopyPrompt(
  brand: string,
  description: string,
  usps: string[],
  audience: string,
  format: AdFormat
): string {
  const formatGuidance: Record<AdFormat, string> = {
    SINGLE_IMAGE: 'a single image ad with strong visual impact',
    VIDEO: 'a short video ad (15-30 seconds)',
  };

  return `Generate compelling ad copy for ${brand} for ${formatGuidance[format]}.

Business description: ${description}
Key selling points: ${usps.join(', ')}
Target audience: ${audience}

Return a JSON object with this exact structure:
{
  "headlines": ["headline1", "headline2", "headline3", "headline4", "headline5"],
  "descriptions": ["description1", "description2", "description3"],
  "ctas": ["SHOP_NOW", "LEARN_MORE"],
  "hashtags": ["#hashtag1", "#hashtag2", "#hashtag3"]
}

Rules:
- Headlines: max 30 characters each, punchy and attention-grabbing
- Descriptions: max 90 characters each, benefit-focused
- CTAs: use only these values: SHOP_NOW, LEARN_MORE, SIGN_UP, GET_OFFER, CONTACT_US, BOOK_NOW, DOWNLOAD, WATCH_MORE
- Hashtags: 3-5 relevant hashtags

Return ONLY valid JSON, no markdown.`;
}

export function allAdCopiesPrompt(
  brand: string,
  description: string,
  usps: string[],
  audience: string
): string {
  return `Generate compelling ad copy for ${brand} for three ad formats in a single response.

Business description: ${description}
Key selling points: ${usps.join(', ')}
Target audience: ${audience}

Return a JSON object with this exact structure:
{
  "SINGLE_IMAGE": {
    "headlines": ["h1", "h2", "h3", "h4", "h5"],
    "descriptions": ["d1", "d2", "d3"],
    "ctas": ["SHOP_NOW"],
    "hashtags": ["#tag1", "#tag2", "#tag3"]
  },
  "VIDEO": {
    "headlines": ["h1", "h2", "h3", "h4", "h5"],
    "descriptions": ["d1", "d2", "d3"],
    "ctas": ["WATCH_MORE"],
    "hashtags": ["#tag1", "#tag2", "#tag3"]
  },
}

Rules:
- Headlines: max 30 characters each, punchy and attention-grabbing
- Descriptions: max 90 characters each, benefit-focused
- CTAs: only these values: SHOP_NOW, LEARN_MORE, SIGN_UP, GET_OFFER, CONTACT_US, BOOK_NOW, DOWNLOAD, WATCH_MORE
- Hashtags: 3-5 relevant hashtags per format
- Tailor each format: SINGLE_IMAGE = punchy/visual, VIDEO = narrative/dynamic

Return ONLY valid JSON, no markdown.`;
}

const TONE_VISUAL_MAP: Record<string, string> = {
  professional: 'clean corporate aesthetic, sharp focus, neutral tones, confident composition',
  playful: 'vibrant colors, dynamic angles, energetic composition, fun atmosphere',
  luxury: 'dark moody lighting, gold accents, shallow depth of field, premium feel, editorial style',
  minimalist: 'lots of whitespace, simple clean background, single hero element, muted palette',
  bold: 'high contrast, saturated colors, dramatic lighting, strong geometric shapes',
};

export function imagePromptFromAdCopy(
  brandName: string,
  headline: string,
  description: string,
  tone: string
): string {
  return `Professional advertisement image for ${brandName}. ${headline}. ${description}. Style: ${tone}, modern, high-quality product photography, clean background, suitable for social media advertising. Shot on professional camera, well-lit, vibrant colors, commercial grade.`;
}

export function videoPromptFromAdCopy(
  brandName: string,
  headline: string,
  description: string,
  tone: string
): string {
  return `Short commercial advertisement video for ${brandName}. Opens with attention-grabbing scene, shows product/service benefits, ends with call to action. Headline: "${headline}". ${description}. Visual style: ${tone}, professional, cinematic quality, suitable for social media ads. Smooth camera movements, good lighting, modern aesthetic.`;
}

export function geminiImagePromptRequest(brand: BrandContext, adCopy: { headline: string; description: string }): string {
  const visualStyle = TONE_VISUAL_MAP[brand.tone] ?? TONE_VISUAL_MAP['professional'];
  const colorHint = brand.primaryColor ? `The brand's primary color is ${brand.primaryColor} — use it as a dominant accent in the environment, lighting, or props.` : '';
  const productHint = brand.primaryProduct ? `Product/service being advertised: ${brand.primaryProduct}.` : '';
  const allUsps = brand.usps.join(', ');
  const allKeywords = brand.keywords.join(', ');

  return `You are a world-class creative director and prompt engineer for gpt-image-2, OpenAI's most advanced photorealistic image model.

Your job is to write ONE image generation prompt for a paid social media advertisement. The image must stop someone mid-scroll and instantly communicate the brand's value.

---
BRAND INTELLIGENCE (extracted from their live website):
- Brand name: ${brand.name}
${brand.tagline ? `- Tagline: "${brand.tagline}"` : ''}
- ${productHint}
- Brand tone: ${brand.tone} — visually this means: ${visualStyle}
- ${colorHint}
- All unique selling points: ${allUsps}
- Brand keywords: ${allKeywords}
- Target audience: ${brand.audience}

AD COPY CONTEXT:
- Headline: "${adCopy.headline}"
- Description: "${adCopy.description}"
---

Using ALL of the above, write a prompt that:
1. Sets a specific scene that feels native to where this brand's audience lives (their workspace, lifestyle, environment)
2. Depicts the emotional outcome of using the product — not the product itself abstractly
3. Specifies exact photographic details: camera (e.g. Sony A7R, 85mm f/1.4), lighting setup (e.g. soft window light from left, golden hour backlight), shot angle, depth of field
4. Uses the brand's color as a deliberate visual element — in clothing, environment, screen glow, props
5. Conveys the brand tone through every detail: textures, surfaces, styling, atmosphere
6. Feels like a real editorial/commercial photo shoot, not AI-generated
7. NO text, logos, words, or UI overlays in the image

Write 3-5 dense, specific sentences. Every word should add visual information.

Return ONLY the prompt text, nothing else.`;
}

export function geminiVideoPromptRequest(brand: BrandContext, adCopy: { headline: string; description: string }, duration: number): string {
  const visualStyle = TONE_VISUAL_MAP[brand.tone] ?? TONE_VISUAL_MAP['professional'];
  const colorHint = brand.primaryColor ? `Brand color ${brand.primaryColor} should appear in the environment, lighting gels, or props throughout.` : '';
  const productHint = brand.primaryProduct ? `Product/service being advertised: ${brand.primaryProduct}.` : '';
  const allUsps = brand.usps.join(', ');
  const allKeywords = brand.keywords.join(', ');

  const paceMap: Record<number, string> = {
    5: 'fast-paced, every shot 0.5-1s, high energy',
    10: 'medium pace, shots 1-2s each, builds momentum',
    15: 'deliberate pacing, shots 2-3s, cinematic rhythm',
  };
  const pace = paceMap[duration] ?? 'medium pace, shots 1-2s each';

  return `You are a world-class creative director and prompt engineer for Seedance, an AI video generation model.

Your job is to write ONE video generation prompt for a ${duration}-second paid social media advertisement. The video must hook the viewer in the first frame and hold attention through the last.

---
BRAND INTELLIGENCE (extracted from their live website):
- Brand name: ${brand.name}
${brand.tagline ? `- Tagline: "${brand.tagline}"` : ''}
- ${productHint}
- Brand tone: ${brand.tone} — visually this means: ${visualStyle}
- ${colorHint}
- All unique selling points: ${allUsps}
- Brand keywords: ${allKeywords}
- Target audience: ${brand.audience}

AD COPY CONTEXT:
- Headline: "${adCopy.headline}"
- Description: "${adCopy.description}"

PACING: ${pace}
---

Using ALL of the above, write a prompt that describes:
1. OPENING FRAME (hook): a tight, specific shot that instantly signals the brand world — what is seen, the texture, the light, the emotion
2. MIDDLE SEQUENCE: 2-3 shots showing the transformation or benefit — what changes for the person using this product/service, shown visually without words
3. CLOSING FRAME: a clean, confident ending shot that leaves an impression — a face, a gesture, an environment
4. CAMERA LANGUAGE throughout: specify motion for each key shot (slow push-in, handheld follow, static wide, whip pan, rack focus)
5. COLOR GRADE: specific look (e.g. warm teal-orange grade, desaturated cool tones, punchy high-contrast, filmic grain)
6. SOUND IMPLICATION: describe the energy/mood that implies a soundtrack (even though video is silent in prompt)
7. NO text overlays, supers, or captions — pure visual narrative

Write 4-6 dense sentences covering the full visual sequence. Be specific about every transition and movement.

Return ONLY the prompt text, nothing else.`;
}
