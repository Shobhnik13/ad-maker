/**
 * Builds one image-generation prompt per AdAngle.
 *
 * Headline pattern: use-case specific — describes the exact buying signal/moment
 * for each industry (like "Find companies hiring for the roles you fill").
 *
 * Image prompt: no per-word color instructions (gpt-image-2 renders those as literal text).
 * Green lives only in the badge and CTA button — headline is dark charcoal + one italic word.
 */

import OpenAI from 'openai';
import { config } from '../../config/index';
import { withRetry } from '../../utils/retry';
import { logger } from '../../config/logger';
import { HEADLINE_SYSTEM, IMAGE_TYPE_RULES, buildImagePrompt } from './prompts';
import type { BrandAnalysis, AdAngle, ImageType } from './analyze';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface AdConcept {
  slug: string;
  badge: string;
  imageType: ImageType;
  headline: string;
  italicWord: string;
  cta: string;
  imagePrompt: string;
  adText: string; // body copy used in the Meta ad creative message field
}

// ─── Headline writer ───────────────────────────────────────────────────────────

async function writeHeadline(
  openai: OpenAI,
  brand: BrandAnalysis,
  angle: AdAngle,
): Promise<{ line1: string; line2: string; italicWord: string; cta: string; adText: string }> {
  const res = await withRetry(
    () =>
      openai.chat.completions.create({
        model: 'gpt-4o',
        messages: [
          { role: 'system', content: HEADLINE_SYSTEM },
          {
            role: 'user',
            content: `
Brand: ${brand.name}
Tagline: ${brand.tagline}
Product: ${brand.productDescription}
CTA verb: ${brand.ctaVerb}
Top USPs: ${brand.topUSPs.join(' | ')}

Industry: ${angle.industry}
Image type: ${angle.imageType}
Buying signal (use this to write the headline): ${angle.buyingSignal}
Their pain: ${angle.painPoint}
Their goal: ${angle.desiredOutcome}
Data point: ${angle.supportingData || 'none'}

Image type rules:
${IMAGE_TYPE_RULES[angle.imageType]}

Write line1 (3-5 words), line2 (3-5 words), italicWord, cta, adText.
The headline MUST be built around the buying signal above — that specific moment, in that industry's own language.`.trim(),
          },
        ],
        temperature: 0.75,
        response_format: { type: 'json_object' },
      }),
    {
      attempts: 3,
      initialDelayMs: 3000,
      onRetry: (attempt, err) =>
        logger.warn('[HEADLINE] Retry', { attempt, industry: angle.industry, err: String(err).slice(0, 80) }),
    },
  );

  const raw = res.choices[0]?.message?.content ?? '{}';
  return JSON.parse(raw) as { line1: string; line2: string; italicWord: string; cta: string; adText: string };
}

// ─── Main export ──────────────────────────────────────────────────────────────

export async function buildAdConcepts(
  brand: BrandAnalysis,
  adStyle: string,
): Promise<AdConcept[]> {
  const openai = new OpenAI({ apiKey: config.openai.apiKey });
  const hasScreenshot = brand.screenshotUrls.length > 0;

  logger.info('[PROMPTS] Writing headlines', { count: brand.adAngles.length, screenshot: hasScreenshot });

  // Sequential loop — avoids N simultaneous GPT-4o calls that trigger rate limits
  const results: AdConcept[] = [];

  for (let i = 0; i < brand.adAngles.length; i++) {
    const angle = brand.adAngles[i]!;
    const copy = await writeHeadline(openai, brand, angle);
    const headline = [copy.line1, copy.line2].filter(Boolean).join(' / ');
    const slug = `${String(i + 1).padStart(2, '0')}-${angle.industry
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 28)}-${angle.imageType}`;

    const imagePrompt = buildImagePrompt(brand, angle, copy, adStyle, hasScreenshot);

    logger.info('[PROMPTS] Headline written', {
      index: i + 1,
      total: brand.adAngles.length,
      imageType: angle.imageType,
      badge: angle.badgeText,
      line1: copy.line1,
      line2: copy.line2,
      italicWord: copy.italicWord,
    });

    results.push({
      slug,
      badge: angle.badgeText,
      imageType: angle.imageType,
      headline,
      italicWord: copy.italicWord,
      cta: copy.cta,
      imagePrompt,
      adText: copy.adText ?? '',
    });
  }

  return results;
}
