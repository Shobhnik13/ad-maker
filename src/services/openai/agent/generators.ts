import OpenAI from 'openai';
import { logger } from '../../../config/logger';
import { IMAGE_PROMPT_SYSTEM, VIDEO_PROMPT_SYSTEM, ENHANCE_SYSTEM, SCREENSHOT_EDIT_SYSTEM, TECH_FLYER_SYSTEM, IMAGE_VARIANTS_SYSTEM } from './prompts';
import type { AdScript } from '../../../types/models';

export interface VideoAndScript {
  seedancePrompt: string;
  motionBlock: string;
  scriptBlock: AdScript;
  hookVariants: string[];
  deliveryNotes: string;
  subjectMotion: string;
}

function fallbackVideoAndScript(): VideoAndScript {
  return {
    seedancePrompt: '',
    motionBlock: '',
    scriptBlock: { hook: '', problem: '', reveal: '', proof: '', cta: '', fullScript: '', hookVariants: [], deliveryNotes: undefined },
    hookVariants: [],
    deliveryNotes: '',
    subjectMotion: '',
  };
}

export async function generateImagePrompt(client: OpenAI, model: string, contextStr: string, screenshots: string[] = [], productType: 'physical_dtc' | 'digital_tech' = 'physical_dtc'): Promise<string> {
  type ContentPart =
    | { type: 'text'; text: string }
    | { type: 'image_url'; image_url: { url: string; detail: 'high' } };

  const userContent: ContentPart[] = [];

  for (const shot of screenshots.slice(0, 3)) {
    userContent.push({ type: 'image_url', image_url: { url: shot, detail: 'high' } });
  }

  const systemPrompt = productType === 'digital_tech' ? TECH_FLYER_SYSTEM : IMAGE_PROMPT_SYSTEM;

  const userInstruction = productType === 'digital_tech'
    ? `Brand research:\n${contextStr}\n\n${screenshots.length > 0 ? `The ${screenshots.length} screenshot(s) above are the real brand website. Study the logo shape/wordmark, exact brand colors, UI style, and any visible product interface carefully — these are your visual ground truth.\n\n` : 'No screenshots — use brand research JSON only.\n\n'}Write the gpt-image-2 flyer prompt now. 200-300 words. Follow every instruction in your system prompt exactly.

EXTRACT THESE FROM THE BRAND RESEARCH AND USE THEM VERBATIM IN THE PROMPT:
- Real brand name and logo (from brand.name)
- Exact hex color from brand.primaryColor — use it for the glow and accent
- Real pricing numbers if present in offerMechanics (discountDetails, guaranteeDetails) or products[].priceRange — build the strikethrough callout
- 3 most compelling USPs from usps[] — convert them into micro UI elements (toggle switch, stat card, checkmark row, etc.)
- Real CTA text from ctaLanguage[] or infer from brand tone
- Social proof from socialProof.stats[] or socialProof.rating — use exact numbers
- Real feature names from products[].keyFeatures[] for the micro element labels
- A pill badge label from the brand context (e.g. "AI-powered", "Free forever", "v2.0", "New")

The output must name exact hex codes, exact pixel weights, exact feature text, exact pricing numbers. Generic placeholder text is forbidden — every string in the prompt must be real brand copy.

Return only the prompt text.`
    : `Brand research:\n${contextStr}\n\n${screenshots.length > 0 ? `The ${screenshots.length} screenshot(s) above are pixel-rendered captures of the actual brand website. Study the product appearance, brand colors, UI, and visual identity carefully — replicate them exactly in your prompt.\n\n` : 'No screenshots available — use the brand research JSON only.\n\n'}Write the DALL-E prompt now. 150-250 words. Ultra-clean DTC product-only style — NO people, NO hands, NO avatars. Apple aesthetic, soft gradient background using brand colors, premium lighting, heavy negative space. The product must look exactly as it appears on the website. Return only the prompt text.`;

  userContent.push({ type: 'text', text: userInstruction });

  logger.info('[GENERATOR] Sending image prompt request', { productType, screenshotsAttached: screenshots.length, contextChars: contextStr.length });

  const response = await client.chat.completions.create({
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userContent },
    ],
    temperature: 0.4,
    max_tokens: 2_000,
  });
  const text = response.choices[0]?.message?.content?.trim() ?? '';
  logger.info('[GENERATOR] imagePrompt done', { productType, words: text.split(' ').length, screenshotsUsed: screenshots.length, promptPreview: text.slice(0, 120) });
  return text;
}

export async function generateVideoAndScript(client: OpenAI, model: string, contextStr: string): Promise<VideoAndScript> {
  const response = await client.chat.completions.create({
    model,
    messages: [
      { role: 'system', content: VIDEO_PROMPT_SYSTEM },
      { role: 'user', content: `Brand context:\n${contextStr}\n\nGenerate the Seedance prompt + script JSON now. Use REAL language from rawResearchNotes. Product name spelled exactly as in brand.name.` },
    ],
    temperature: 0.4,
    max_tokens: 3_000,
  });

  const text = response.choices[0]?.message?.content ?? '';
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) {
    logger.warn('[GENERATOR] video+script JSON not found, using fallback');
    return fallbackVideoAndScript();
  }
  try {
    type RawOut = {
      seedancePrompt?: string;
      motionBlock?: string;
      scriptBlock?: { hook?: string; problem?: string; reveal?: string; proof?: string; cta?: string; fullScript?: string };
      hookVariants?: string[];
      deliveryNotes?: string;
      subjectMotion?: string;
    };
    const r = JSON.parse(match[0]) as RawOut;
    const sb = r.scriptBlock ?? {};
    logger.info('[GENERATOR] video+script done', {
      seedancePromptChars: r.seedancePrompt?.length ?? 0,
      hook: sb.hook?.slice(0, 60),
      variants: r.hookVariants?.length ?? 0,
    });
    return {
      seedancePrompt: r.seedancePrompt ?? '',
      motionBlock: r.motionBlock ?? '',
      scriptBlock: {
        hook: sb.hook ?? '',
        problem: sb.problem ?? '',
        reveal: sb.reveal ?? '',
        proof: sb.proof ?? '',
        cta: sb.cta ?? '',
        fullScript: sb.fullScript ?? [sb.hook, sb.problem, sb.reveal, sb.proof, sb.cta].filter(Boolean).join(' '),
        hookVariants: r.hookVariants ?? [],
        deliveryNotes: r.deliveryNotes ?? undefined,
      },
      hookVariants: r.hookVariants ?? [],
      deliveryNotes: r.deliveryNotes ?? '',
      subjectMotion: r.subjectMotion ?? '',
    };
  } catch {
    logger.warn('[GENERATOR] video+script JSON parse failed, using fallback');
    return fallbackVideoAndScript();
  }
}

export async function generateEditPrompt(client: OpenAI, model: string, contextStr: string, screenshots: string[] = [], productType: 'physical_dtc' | 'digital_tech' = 'physical_dtc'): Promise<string> {
  type ContentPart =
    | { type: 'text'; text: string }
    | { type: 'image_url'; image_url: { url: string; detail: 'high' } };

  const userContent: ContentPart[] = [];

  for (const shot of screenshots.slice(0, 2)) {
    userContent.push({ type: 'image_url', image_url: { url: shot, detail: 'high' } });
  }

  const systemPrompt = productType === 'digital_tech' ? TECH_FLYER_SYSTEM : SCREENSHOT_EDIT_SYSTEM;

  const userInstruction = productType === 'digital_tech'
    ? `Brand research:\n${contextStr}\n\n${screenshots.length > 0 ? `The ${screenshots.length} screenshot(s) above are the real brand website. Study the logo shape/wordmark, exact brand colors (#hex), UI components, and any visible product interface — these are your visual reference.\n\n` : ''}Write the gpt-image-2 EDIT instruction now. 150-200 words. Tell gpt-image-2 exactly how to transform this screenshot into a premium tech product flyer.

The instruction must specify:
1. REMOVE: all browser chrome, navigation bars, headers, footers, URL bars, background website content, generic stock elements
2. BACKGROUND: replace with a deep dark canvas (#0d0d0d) + soft radial glow in the brand's exact primary color (name the hex from brand.primaryColor or extract from screenshot)
3. KEEP: the product logo/wordmark — place it prominently at top-center
4. ADD (describe exactly): floating UI mockup or glassmorphism card showing the product interface; 3 micro UI elements (pick from: toggle switch "Feature: ON", stat card "X users / Y% faster", checkmark rows, terminal snippet, notification toast); pricing strikethrough callout if pricing data exists (old price crossed out, new price large + bold, "You save $X" lime pill); social proof pill if stats exist; CTA button at bottom with real CTA text from the brand
5. Use exact brand colors from the screenshot — name hex codes in the instruction
6. Typography: single sans-serif (Inter/Geist), bold headline, muted subtext #888

All text referenced must be real brand copy from the research JSON — no lorem ipsum.

Return only the instruction text.`
    : `Brand research:\n${contextStr}\n\n${screenshots.length > 0 ? `The ${screenshots.length} screenshot(s) above are the real website. Study the main product and brand colors carefully.\n\n` : ''}Write the gpt-image-2 edit instruction now. 100-150 words. Tell it to keep the product exact, remove all website UI, clean gradient background using brand colors. Return only the instruction text.`;

  userContent.push({ type: 'text', text: userInstruction });

  logger.info('[GENERATOR] Generating screenshot edit prompt', { productType, screenshotsAttached: screenshots.length });

  const response = await client.chat.completions.create({
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userContent },
    ],
    temperature: 0.3,
    max_tokens: 400,
  });

  const text = response.choices[0]?.message?.content?.trim() ?? '';
  logger.info('[GENERATOR] editPrompt done', { productType, words: text.split(' ').length, preview: text.slice(0, 100) });
  return text;
}

export async function generateEditPrompts(
  client: OpenAI,
  model: string,
  contextStr: string,
  screenshots: string[] = [],
  productType: 'physical_dtc' | 'digital_tech' = 'physical_dtc',
): Promise<string[]> {
  type ContentPart =
    | { type: 'text'; text: string }
    | { type: 'image_url'; image_url: { url: string; detail: 'high' } };

  const userContent: ContentPart[] = [];

  for (const shot of screenshots.slice(0, 3)) {
    userContent.push({ type: 'image_url', image_url: { url: shot, detail: 'high' } });
  }

  userContent.push({
    type: 'text',
    text: `productType: ${productType}

Brand research JSON:
${contextStr}

${screenshots.length > 0 ? `The ${screenshots.length} screenshot(s) above are the real rendered brand website. Study: logo shape/wordmark, exact brand colors, UI style, visible product interface, pricing, social proof stats — use these as ground truth for all 3 prompts.\n\n` : 'No screenshots — use brand research JSON only.\n\n'}Generate 3 DISTINCT gpt-image-2 prompts following the slot templates for productType "${productType}":
- Slot 0: ${productType === 'digital_tech' ? 'Feature spotlight — one feature + UI element + Install/Download CTA. Dark bg with brand glow.' : 'Product hero + CTA — product centered, headline, "Order Now"/"Try Now", website URL.'}
- Slot 1: ${productType === 'digital_tech' ? 'Social proof — star rating, review count, testimonial pills. Light or contrasting bg.' : 'Product + benefits — different product angle, 2-3 checkmark benefit lines, no CTA.'}
- Slot 2: ${productType === 'digital_tech' ? 'Value/offer — pricing strikethrough callout (if pricing exists) OR different feature. "Try free" label.' : 'Social proof — product + large star rating, review count, one testimonial quote pill.'}

MANDATORY: Extract REAL brand copy — actual headlines from adCopy.headlines[], real USPs from usps[], exact pricing from offerMechanics, exact rating from socialProof.rating, exact review count from socialProof.stats[], real feature names from products[].keyFeatures[], website domain from the URL field. No placeholder text ever.

Each prompt: 150-220 words, hyper-specific (exact hex colors, exact text strings, exact element positions). End each with quality modifiers: "Dribbble-quality, ultra-sharp, 8k detail, professional ad creative, no AI slop, no clutter."

Return ONLY valid JSON: { "prompts": ["<slot 0 prompt>", "<slot 1 prompt>", "<slot 2 prompt>"] }`,
  });

  logger.info('[GENERATOR] Generating 3 variant prompts', { productType, screenshotsAttached: screenshots.length });

  const response = await client.chat.completions.create({
    model,
    messages: [
      { role: 'system', content: IMAGE_VARIANTS_SYSTEM },
      { role: 'user', content: userContent },
    ],
    temperature: 0.5,
    max_tokens: 4_000,
  });

  const text = response.choices[0]?.message?.content ?? '';
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) {
    logger.warn('[GENERATOR] No JSON in variant prompts response — falling back to single prompt');
    return [];
  }
  try {
    const parsed = JSON.parse(match[0]) as { prompts?: string[] };
    const prompts = (parsed.prompts ?? []).filter((p) => typeof p === 'string' && p.trim().length > 0);
    logger.info('[GENERATOR] Variant prompts done', { count: prompts.length, slot0: prompts[0]?.slice(0, 80) });
    return prompts;
  } catch {
    logger.warn('[GENERATOR] Variant prompts JSON parse failed');
    return [];
  }
}

export async function enhancePrompts(
  client: OpenAI,
  model: string,
  imagePrompt: string,
  videoPrompt: string,
  brandContext?: string,
): Promise<{ imagePrompt: string; videoPrompt: string }> {
  const userMsg = [
    brandContext ? `Brand context: ${brandContext}` : '',
    `IMAGE PROMPT (enhance this):\n${imagePrompt}`,
    `VIDEO PROMPT (enhance this):\n${videoPrompt}`,
  ].filter(Boolean).join('\n\n');

  logger.info('[ENHANCE] Enhancing user-reviewed prompts', { imageChars: imagePrompt.length, videoChars: videoPrompt.length });

  const response = await client.chat.completions.create({
    model,
    messages: [
      { role: 'system', content: ENHANCE_SYSTEM },
      { role: 'user', content: userMsg },
    ],
    temperature: 0.3,
    max_tokens: 8_000,
  });

  const text = response.choices[0]?.message?.content ?? '';
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) {
    logger.warn('[ENHANCE] No JSON in response, using originals');
    return { imagePrompt, videoPrompt };
  }
  try {
    const parsed = JSON.parse(match[0]) as { imagePrompt?: string; videoPrompt?: string };
    return {
      imagePrompt: parsed.imagePrompt?.trim() || imagePrompt,
      videoPrompt: parsed.videoPrompt?.trim() || videoPrompt,
    };
  } catch {
    logger.warn('[ENHANCE] JSON parse failed, using originals');
    return { imagePrompt, videoPrompt };
  }
}
