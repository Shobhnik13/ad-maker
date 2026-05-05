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
import { ANALYSIS_SYSTEM } from './prompts';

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
    console.log('[EXA] No API key — skipping');
    return '';
  }

  console.log('[EXA] Running two parallel industry queries...');

  const [siteData, categoryData] = await Promise.all([
    runExaSearch(`${url} customers use cases industries who uses it testimonials case studies`),
    runExaSearch(`${productCategory} which B2B industries need it most use cases verticals who benefits`),
  ]);

  const combined = [
    siteData ? '=== WHO USES THIS PRODUCT (site-specific) ===' : '',
    siteData,
    categoryData ? '\n=== WHICH INDUSTRIES NEED THIS CATEGORY ===' : '',
    categoryData,
  ]
    .filter(Boolean)
    .join('\n');

  console.log(`[EXA] Got ${combined.length} chars of industry data`);
  return combined.slice(0, 6000);
}

// ─── Firecrawl: homepage + priority sub-pages with screenshots ────────────────

interface ScrapeResult {
  content: string;
  screenshotUrls: string[];
}

async function scrapeSite(url: string): Promise<ScrapeResult> {
  console.log(`[SCRAPE] Crawling ${url}...`);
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
          console.warn(`[SCRAPE] Retry ${attempt} homepage: ${String(err).slice(0, 80)}`),
      },
    );
    content = (home as { markdown?: string }).markdown ?? '';
    const shot = (home as { screenshot?: string }).screenshot;
    if (shot) screenshotUrls.push(shot);
    console.log(`[SCRAPE] Homepage: ${content.length} chars, screenshot: ${shot ? 'yes' : 'no'}`);
  } catch (err) {
    console.warn('[SCRAPE] Homepage failed after retries:', String(err));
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
              console.warn(`[SCRAPE] Retry ${attempt} sub-page ${pageUrl}: ${String(err).slice(0, 80)}`),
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

  console.log(`[SCRAPE] Total: ${content.length} chars, ${screenshotUrls.length} screenshots`);
  return { content: content.slice(0, 14000), screenshotUrls };
}

// ─── GPT-4o: chain-of-thought analysis → industry angles ─────────────────────

export async function analyzeBrand(url: string, numAds: number): Promise<BrandAnalysis> {
  const [scrape, exaData] = await Promise.all([
    scrapeSite(url),
    runExaResearch(url, 'B2B sales automation outreach software'),
  ]);

  const { content: siteContent, screenshotUrls } = scrape;

  const combinedInput = [
    '=== WEBSITE CONTENT ===',
    siteContent,
    exaData ? '\n=== INDUSTRY RESEARCH ===' : '',
    exaData,
  ]
    .filter(Boolean)
    .join('\n');

  console.log(`[ANALYZE] Running GPT-4o chain-of-thought analysis (${numAds} angles)...`);

  const openai = new OpenAI({ apiKey: config.openai.apiKey });

  const response = await withRetry(
    () =>
      openai.chat.completions.create({
        model: 'gpt-4o',
        messages: [
          { role: 'system', content: ANALYSIS_SYSTEM },
          {
            role: 'user',
            content: `Analyze this brand. Generate EXACTLY ${numAds} ad angles — each for a genuinely different hyper-specific industry.\n\n${combinedInput}`,
          },
        ],
        temperature: 0.7,
        response_format: { type: 'json_object' },
        max_tokens: 6000,
      }),
    {
      attempts: 3,
      initialDelayMs: 5000,
      onRetry: (attempt, err) =>
        console.warn(`[ANALYZE] GPT-4o retry ${attempt}: ${String(err).slice(0, 80)}`),
    },
  );

  const raw = response.choices[0]?.message?.content ?? '{}';
  const parsed = JSON.parse(raw) as BrandAnalysis;
  parsed.screenshotUrls = screenshotUrls;

  console.log(
    `[ANALYZE] Done. Brand: "${parsed.name}", category: "${parsed.productCategory}", angles: ${parsed.adAngles?.length ?? 0}, screenshots: ${screenshotUrls.length}`,
  );

  return parsed;
}
