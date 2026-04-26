import type { AdFormat } from '../../types/models';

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
    CAROUSEL: 'a carousel ad with multiple swipeable cards',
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
