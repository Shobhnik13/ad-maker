import Exa from 'exa-js';
import { config } from '../../config/index';
import { logger } from '../../config/logger';

export interface CompetitiveIntel {
  competitors: string[];
  positiveReviews: string[];
  userComplaints: string[];
  whyUsersLeave: string[];
  unmetNeeds: string[];
  featureGaps: string[];
  userExpectations: string[];
  competitorInsights: Array<{
    name: string;
    strengths: string[];
    adHooks: string[];
  }>;
  rawSynthesis: string; // full synthesized text from deep-lite for the summariser
}

function buildQuery(brandName: string, brandUrl: string, productCategory: string): string {
  return `${brandUrl} ${brandName} ${productCategory} competitors user reviews Reddit discussions complaints ad hooks high converting ads examples TikTok ads hooks Meta ads library examples what makes ads go viral marketing psychology hooks pain points user frustrations best performing ad copy examples of this market section why users leave alternatives feature gaps unmet needs`;
}

export class ExaService {
  private client: Exa | null = null;

  private getClient(): Exa {
    if (!this.client) {
      this.client = new Exa(config.exa.apiKey);
    }
    return this.client;
  }

  async deepResearch(
    brandName: string,
    productCategory: string,
    _brandSnippet: string,
    brandUrl?: string,
  ): Promise<CompetitiveIntel> {
    if (!config.exa.apiKey) {
      logger.warn('[EXA] No EXA_API_KEY — skipping research');
      return emptyIntel();
    }

    const url = brandUrl ?? brandName;
    const query = buildQuery(brandName, url, productCategory);
    logger.info('[EXA] deep-lite search', { brandName, query: query.slice(0, 120) });

    try {
      const result = await (this.getClient() as unknown as {
        search: (q: string, opts: object) => Promise<{
          results: Array<{ title?: string; url?: string; text?: string; highlights?: string[] }>;
          output?: { content?: string };
        }>;
      }).search(query, {
        numResults: 10,
        type: 'deep-lite',
        outputSchema: { type: 'text' },
        contents: {
          text: { maxCharacters: 3000 },
          highlights: { maxCharacters: 2000 },
        },
      });

      const synthesis = result.output?.content ?? '';
      const perResult = result.results
        .map((r) => {
          const parts: string[] = [];
          if (r.title || r.url) parts.push(`## [${r.title ?? r.url}]`);
          if (r.highlights?.length) parts.push(r.highlights.join(' | '));
          if (r.text) parts.push(r.text.slice(0, 2000));
          return parts.join('\n');
        })
        .filter(Boolean)
        .join('\n\n---\n\n');

      const combined = [synthesis, perResult].filter(Boolean).join('\n\n===\n\n');

      // ── Full debug log so you can see exactly what Exa returned ────────────
      logger.info('[EXA] deep-lite raw output', {
        brandName,
        synthesis: synthesis || '(empty)',
        synthesisChars: synthesis.length,
        resultCount: result.results.length,
        highlightCount: result.results.reduce((n, r) => n + (r.highlights?.length ?? 0), 0),
        textCount: result.results.filter((r) => r.text).length,
        highlights: result.results.map((r) => ({
          title: r.title,
          url: r.url,
          highlights: r.highlights ?? [],
          textChars: r.text?.length ?? 0,
        })),
        combinedChars: combined.length,
        combinedPreview: combined.slice(0, 800),
      });

      // Return raw — the GPT summariser agent will extract structured fields
      // We also do a lightweight parse pass to pull competitors for routing logic
      const competitors = extractCompetitorNames(synthesis, brandName);

      return {
        competitors,
        positiveReviews: [],
        userComplaints: [],
        whyUsersLeave: [],
        unmetNeeds: [],
        featureGaps: [],
        userExpectations: [],
        competitorInsights: [],
        rawSynthesis: combined.slice(0, 15_000),
      };
    } catch (err) {
      logger.warn('[EXA] deep-lite search failed', { brandName, err: String(err) });
      return emptyIntel();
    }
  }
}

// Lightweight competitor name extractor from synthesis text
// The GPT summariser does the real extraction — this is just for routing
function extractCompetitorNames(text: string, brandName: string): string[] {
  if (!text) return [];
  const brand = brandName.toLowerCase();

  // Match capitalized brand-looking words near "competitor", "alternative", "vs" patterns
  const vsPattern = /\b([A-Z][a-zA-Z]{2,}(?:\s[A-Z][a-zA-Z]{2,})?)\s+(?:vs\.?|versus)\s+([A-Z][a-zA-Z]{2,})/g;
  const altPattern = /(?:alternatives?|competitors?)\s+(?:include|like|such as|:)\s+([A-Z][a-zA-Z]{2,}(?:,\s*[A-Z][a-zA-Z]{2,})*)/gi;

  const found = new Set<string>();

  for (const m of text.matchAll(vsPattern)) {
    [m[1], m[2]].filter(Boolean).forEach((n) => {
      if (n && !n.toLowerCase().includes(brand)) found.add(n.trim());
    });
  }

  for (const m of text.matchAll(altPattern)) {
    m[1]?.split(/,\s*/).forEach((n) => {
      const clean = n.trim();
      if (clean && !clean.toLowerCase().includes(brand)) found.add(clean);
    });
  }

  return [...found].slice(0, 5);
}

function emptyIntel(): CompetitiveIntel {
  return {
    competitors: [],
    positiveReviews: [],
    userComplaints: [],
    whyUsersLeave: [],
    unmetNeeds: [],
    featureGaps: [],
    userExpectations: [],
    competitorInsights: [],
    rawSynthesis: '',
  };
}

export const exaService = new ExaService();
