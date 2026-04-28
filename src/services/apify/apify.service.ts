import { config } from '../../config/index';
import { logger } from '../../config/logger';

export interface CompetitorAd {
  competitor: string;
  copy: string;
  cta: string | null;
}

type ApifyAdItem = Record<string, unknown>;

function buildAdLibraryUrl(competitor: string): string {
  const params = new URLSearchParams({
    active_status: 'all',
    ad_type: 'all',
    country: 'US',
    q: competitor,
    search_type: 'keyword_unordered',
  });
  return `https://www.facebook.com/ads/library/?${params.toString()}`;
}

function extractCopy(item: ApifyAdItem): string {
  const candidates = [
    item['adText'],
    item['body'],
    item['ad_creative_body'],
    item['description'],
    item['message'],
    item['text'],
    (item['snapshot'] as Record<string, unknown> | undefined)?.['body'],
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim();
  }
  return '';
}

function extractCta(item: ApifyAdItem): string | null {
  const candidates = [
    item['ctaText'],
    item['ctaType'],
    item['cta'],
    item['callToAction'],
    item['call_to_action_type'],
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim();
  }
  return null;
}

export class ApifyService {
  async scrapeCompetitorAds(competitors: string[], maxPerCompetitor = 7): Promise<CompetitorAd[]> {
    if (!config.apify.token) {
      logger.warn('[APIFY] No APIFY_TOKEN set, skipping competitor ad scraping');
      return [];
    }

    const allAds: CompetitorAd[] = [];

    for (const competitor of competitors.slice(0, 3)) {
      try {
        const ads = await this.scrapeOne(competitor, maxPerCompetitor);
        logger.info('[APIFY] Scraped competitor ads', { competitor, count: ads.length });
        allAds.push(...ads);
      } catch (err) {
        logger.warn('[APIFY] Failed to scrape competitor, skipping', { competitor, err: String(err) });
      }
    }

    logger.info('[APIFY] Total competitor ads scraped', { total: allAds.length });
    return allAds;
  }

  private async scrapeOne(competitor: string, maxResults: number): Promise<CompetitorAd[]> {
    const url = `https://api.apify.com/v2/acts/apify~facebook-ads-scraper/run-sync-get-dataset-items?token=${config.apify.token}&timeout=60&memory=1024`;

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        startUrls: [{ url: buildAdLibraryUrl(competitor) }],
        resultsLimit: maxResults,
      }),
      signal: AbortSignal.timeout(75_000),
    });

    if (!res.ok) throw new Error(`Apify HTTP ${res.status}: ${await res.text()}`);

    const items = (await res.json()) as ApifyAdItem[];

    return items
      .slice(0, maxResults)
      .map((item) => ({
        competitor,
        copy: extractCopy(item),
        cta: extractCta(item),
      }))
      .filter((ad) => ad.copy.length > 0);
  }
}

export const apifyService = new ApifyService();
