import { config } from '../../config/index';
import { logger } from '../../config/logger';

interface SerperResponse {
  organic?: Array<{ title: string; snippet: string }>;
  relatedSearches?: Array<{ query: string }>;
}

function parseCompetitors(data: SerperResponse, brandName: string): string[] {
  const brand = brandName.toLowerCase();
  const found = new Set<string>();

  // Related searches: "kayak alternatives" → Kayak is a competitor
  for (const rs of data.relatedSearches ?? []) {
    const m = rs.query.match(/^(.+?)\s+alternatives?$/i);
    if (m?.[1]) {
      const name = m[1].trim();
      if (!name.toLowerCase().includes(brand) && name.split(' ').length <= 3) {
        found.add(name);
      }
    }
  }

  // Organic titles/snippets: "X vs Y" patterns
  for (const result of (data.organic ?? []).slice(0, 5)) {
    const text = `${result.title} ${result.snippet}`;
    const vsMatches = [
      ...text.matchAll(/\b([A-Z][a-zA-Z]{2,}(?:\s[A-Z][a-zA-Z]{2,})?)\s+vs\.?\s+([A-Z][a-zA-Z]{2,}(?:\s[A-Z][a-zA-Z]{2,})?)/g),
    ];
    for (const m of vsMatches) {
      [m[1], m[2]].filter(Boolean).forEach((name) => {
        if (!name!.toLowerCase().includes(brand)) found.add(name!);
      });
    }
  }

  return [...found].filter((n) => n.length > 2).slice(0, 3);
}

export class SerperService {
  async searchCompetitors(brandName: string, keywords: string[] = []): Promise<string[]> {
    if (!config.serper.apiKey) {
      logger.warn('[COMPETITOR] No SERPER_API_KEY set, skipping competitor search');
      return [];
    }

    // For unknown brands, searching "{brand} alternatives" returns nothing useful.
    // Use keywords to describe the product category instead.
    const categoryHint = keywords.slice(0, 3).join(' ');
    const query = categoryHint
      ? `${brandName} alternatives ${categoryHint}`
      : `${brandName} alternatives`;

    try {
      const res = await fetch('https://google.serper.dev/search', {
        method: 'POST',
        headers: {
          'X-API-KEY': config.serper.apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ q: query, num: 5 }),
        signal: AbortSignal.timeout(10_000),
      });

      if (!res.ok) throw new Error(`Serper HTTP ${res.status}`);

      const data = (await res.json()) as SerperResponse;

      logger.info('[COMPETITOR] Serper raw response', {
        query,
        organic: data.organic?.map((r) => r.title),
        relatedSearches: data.relatedSearches?.map((r) => r.query),
      });

      const competitors = parseCompetitors(data, brandName);
      logger.info('[COMPETITOR] Serper identified competitors', { brandName, competitors });
      return competitors;
    } catch (err) {
      logger.warn('[COMPETITOR] Serper failed, skipping', { brandName, err: String(err) });
      return [];
    }
  }
}

export const serperService = new SerperService();
