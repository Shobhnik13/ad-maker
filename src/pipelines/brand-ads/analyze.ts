/**
 * Deep brand + industry analysis for a given URL.
 *
 * Research phase:
 *   - Firecrawl: homepage + sub-pages including /customers, /case-studies (markdown + screenshot)
 *   - Exa: TWO parallel queries — one site-specific, one category-level — for industry discovery
 *
 * Analysis phase:
 *   - GPT-4o with chain-of-thought reasoning: first understands the product's core value mechanism,
 *     then maps it to hyper-specific industries, then generates ad angles with imageType variety
 */

import OpenAI from 'openai';
import Exa from 'exa-js';
import { FirecrawlAppV1 } from '@mendable/firecrawl-js';
import { config } from '../../config/index';
import { withRetry } from '../../utils/retry';
import { logger } from '../../config/logger';
import { ANALYSIS_SYSTEM, INDUSTRY_DISCOVERY_SYSTEM } from './prompts';

// ─── Types ────────────────────────────────────────────────────────────────────

export type ImageType =
  | 'pain_point'        // PAS: leads with the problem (P)
  | 'outcome'           // PAS: leads with the aspiration / after state (A)
  | 'social_proof'      // credibility-led: stat, user count, or quote
  | 'feature_highlight' // spotlights one specific product capability
  | 'competitor_swap';  // contrast framing: old way broken, new way better

export interface AdAngle {
  industry: string;           // hyper-specific, e.g. "IT Managed Service Providers"
  badgeText: string;          // "FOR IT MSPS" — max 4 words after FOR
  imageType: ImageType;
  buyingSignal: string;       // the specific observable event that makes a company a perfect prospect
  painPoint: string;
  desiredOutcome: string;
  supportingData: string;     // real number/quote if available, else ""
}

export interface BrandAnalysis {
  name: string;
  founderOrSubtitle: string | null;
  tagline: string;
  primaryColor: string;
  productDescription: string;
  topUSPs: string[];
  ctaVerb: string;
  productCategory: string;
  adAngles: AdAngle[];
  screenshotUrls: string[];
}

// ─── Exa: two parallel focused queries ────────────────────────────────────────

async function runExaSearch(query: string): Promise<string> {
  const exa = new Exa(config.exa.apiKey);
  try {
    const result = await (exa as unknown as {
      search: (q: string, opts: object) => Promise<{
        results: Array<{ text?: string; highlights?: string[] }>;
        output?: { content?: string };
      }>;
    }).search(query, {
      numResults: 8,
      type: 'deep-lite',
      outputSchema: { type: 'text' },
      contents: { text: { maxCharacters: 800 }, highlights: { numSentences: 2 } },
    });

    const snippets = result.results
      .flatMap((r) => [...(r.highlights ?? []), (r.text ?? '').slice(0, 400)])
      .filter(Boolean)
      .join('\n---\n');

    return [result.output?.content ?? '', snippets].filter(Boolean).join('\n\n');
  } catch {
    return '';
  }
}

async function runExaResearch(url: string, productCategory: string): Promise<string> {
  if (!config.exa.apiKey) {
    logger.info('[EXA] No API key — skipping');
    return '';
  }

  logger.info(`[EXA] Running two parallel queries for category: "${productCategory}"...`);

  const [siteData, categoryData] = await Promise.all([
    runExaSearch(`${url} customers use cases industries who uses it testimonials case studies`),
    runExaSearch(`${productCategory} which industries need it most use cases verticals who benefits`),
  ]);

  const combined = [
    siteData ? '=== WHO USES THIS PRODUCT (site-specific) ===' : '',
    siteData,
    categoryData ? '\n=== WHICH INDUSTRIES NEED THIS CATEGORY ===' : '',
    categoryData,
  ]
    .filter(Boolean)
    .join('\n');

  logger.info('[EXA] Got industry data', { chars: combined.length });
  return combined.slice(0, 6000);
}

// ─── Firecrawl: homepage + priority sub-pages with screenshots ────────────────

interface ScrapeResult {
  content: string;
  screenshotUrls: string[];
}

async function scrapeSite(url: string): Promise<ScrapeResult> {
  logger.info('[SCRAPE] Crawling', { url });
  const fc = new FirecrawlAppV1({ apiKey: config.firecrawl.apiKey });
  let content = '';
  const screenshotUrls: string[] = [];

  try {
    const home = await withRetry(
      () => fc.scrapeUrl(url, { formats: ['markdown', 'screenshot'] as never, onlyMainContent: false }),
      {
        attempts: 3,
        initialDelayMs: 2000,
        onRetry: (attempt, err) =>
          logger.warn('[SCRAPE] Retry homepage', { attempt, err: String(err).slice(0, 80) }),
      },
    );
    content = (home as { markdown?: string }).markdown ?? '';
    const shot = (home as { screenshot?: string }).screenshot;
    if (shot) screenshotUrls.push(shot);
    logger.info('[SCRAPE] Homepage done', { chars: content.length, screenshot: !!shot });
  } catch (err) {
    logger.warn('[SCRAPE] Homepage failed after retries', { err: String(err) });
    content = `URL: ${url}`;
  }

  try {
    const mapResult = await withRetry(
      () => fc.mapUrl(url, { limit: 30 }),
      { attempts: 2, initialDelayMs: 1000 },
    );
    const links: string[] = (mapResult as { links?: string[] }).links ?? [];

    const subPages = links
      .filter((l) =>
        /pricing|features|about|how|solutions|use-case|customers|case-study|testimonials|success/i.test(l),
      )
      .slice(0, 4);

    for (const pageUrl of subPages) {
      try {
        const page = await withRetry(
          () => fc.scrapeUrl(pageUrl, { formats: ['markdown', 'screenshot'] as never, onlyMainContent: true }),
          {
            attempts: 2,
            initialDelayMs: 1000,
            onRetry: (attempt, err) =>
              logger.warn('[SCRAPE] Retry sub-page', { attempt, pageUrl, err: String(err).slice(0, 80) }),
          },
        );
        const md = (page as { markdown?: string }).markdown ?? '';
        const shot = (page as { screenshot?: string }).screenshot;
        if (md.length > 300) content += `\n\n─── ${pageUrl} ───\n${md.slice(0, 2500)}`;
        if (shot && screenshotUrls.length < 3) screenshotUrls.push(shot);
      } catch {
        // skip page after retries exhausted
      }
    }
  } catch {
    // map failed — proceed without sub-pages
  }

  logger.info('[SCRAPE] Total', { chars: content.length, screenshots: screenshotUrls.length });
  return { content: content.slice(0, 14000), screenshotUrls };
}

// ─── Phase 1: brand profiling + industry discovery ────────────────────────────

interface DiscoveredIndustry {
  name: string;
  score: number;
  buyingSignal: string;
}

interface BrandProfile {
  productCategory: string;
  whatItDoes: string;
  whatItDoesNOT: string;
  industries: DiscoveredIndustry[];
}

async function discoverRelevantIndustries(
  siteContent: string,
  exaData: string,
  openai: OpenAI,
  numAds: number,
): Promise<BrandProfile> {
  const combinedInput = [
    '=== WEBSITE CONTENT ===',
    siteContent,
    exaData ? '\n=== INDUSTRY RESEARCH ===' : '',
    exaData,
  ]
    .filter(Boolean)
    .join('\n');

  logger.info('[DISCOVER] Running Phase 1: brand profiling + industry scoring...');

  const response = await withRetry(
    () =>
      openai.chat.completions.create({
        model: 'gpt-4o',
        messages: [
          { role: 'system', content: INDUSTRY_DISCOVERY_SYSTEM },
          {
            role: 'user',
            content: `Analyze this product and identify all relevant industries. We need at least ${numAds} industries with score >= 7.\n\n${combinedInput}`,
          },
        ],
        temperature: 0.3,
        response_format: { type: 'json_object' },
        max_tokens: 3000,
      }),
    {
      attempts: 3,
      initialDelayMs: 3000,
      onRetry: (attempt, err) =>
        logger.warn('[DISCOVER] GPT-4o retry', { attempt, err: String(err).slice(0, 80) }),
    },
  );

  const raw = response.choices[0]?.message?.content ?? '{}';
  const profile = JSON.parse(raw) as BrandProfile;

  // Filter to relevant industries, lowering threshold if needed to have enough for numAds
  const threshold7 = profile.industries.filter((i) => i.score >= 7);
  const threshold6 = profile.industries.filter((i) => i.score >= 6);
  profile.industries = threshold7.length >= numAds ? threshold7 : threshold6;
  profile.industries.sort((a, b) => b.score - a.score);

  logger.info('[DISCOVER] Done', {
    productCategory: profile.productCategory,
    relevantIndustries: profile.industries.length,
    whatItDoes: profile.whatItDoes,
    whatItDoesNOT: profile.whatItDoesNOT,
  });

  return profile;
}

// ─── Phase 2: angle generation constrained to approved industries ─────────────

export async function analyzeBrand(url: string, numAds: number): Promise<BrandAnalysis> {
  const openai = new OpenAI({ apiKey: config.openai.apiKey });

  // Initial scrape + broad Exa pass (category will be refined after Phase 1)
  const [scrape, initialExaData] = await Promise.all([
    scrapeSite(url),
    runExaResearch(url, 'product customers use cases industries'),
  ]);

  const { content: siteContent, screenshotUrls } = scrape;

  // Phase 1: discover what this product does and which industries are genuinely relevant
  const profile = await discoverRelevantIndustries(siteContent, initialExaData, openai, numAds);

  // Re-run Exa with the real product category now that we know it
  const refinedExaData = await runExaResearch(url, profile.productCategory);

  const combinedInput = [
    '=== WEBSITE CONTENT ===',
    siteContent,
    refinedExaData ? '\n=== INDUSTRY RESEARCH ===' : '',
    refinedExaData,
  ]
    .filter(Boolean)
    .join('\n');

  // Build the approved industry list to inject into the prompt
  const approvedIndustriesText = profile.industries
    .map((ind, i) => `${i + 1}. ${ind.name} (relevance: ${ind.score}/10) — buying signal: ${ind.buyingSignal}`)
    .join('\n');

  const userMessage = `Analyze this brand. Generate EXACTLY ${numAds} ad angles — each for a genuinely different industry from the APPROVED LIST below.

WHAT THIS PRODUCT DOES:
${profile.whatItDoes}

WHAT THIS PRODUCT IS NOT FOR (hard constraint — do not generate angles for these audiences):
${profile.whatItDoesNOT}

APPROVED INDUSTRIES (use ONLY these — do not add any industry not on this list):
${approvedIndustriesText}

${combinedInput}`;

  logger.info('[ANALYZE] Running Phase 2: angle generation', { numAds, approvedIndustries: profile.industries.length });

  const response = await withRetry(
    () =>
      openai.chat.completions.create({
        model: 'gpt-4o',
        messages: [
          { role: 'system', content: ANALYSIS_SYSTEM },
          { role: 'user', content: userMessage },
        ],
        temperature: 0.7,
        response_format: { type: 'json_object' },
        max_tokens: 6000,
      }),
    {
      attempts: 3,
      initialDelayMs: 5000,
      onRetry: (attempt, err) =>
        logger.warn('[ANALYZE] GPT-4o retry', { attempt, err: String(err).slice(0, 80) }),
    },
  );

  const raw = response.choices[0]?.message?.content ?? '{}';
  const parsed = JSON.parse(raw) as BrandAnalysis;
  parsed.screenshotUrls = screenshotUrls;

  logger.info('[ANALYZE] Done', {
    brand: parsed.name,
    category: parsed.productCategory,
    angles: parsed.adAngles?.length ?? 0,
    screenshots: screenshotUrls.length,
  });

  return parsed;
}
