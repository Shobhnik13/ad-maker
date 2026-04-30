import { FirecrawlAppV1 } from '@mendable/firecrawl-js';
import { config } from '../../config/index';
import { logger } from '../../config/logger';

type FC = InstanceType<typeof FirecrawlAppV1>;

export class FirecrawlService {
  private client: FC | null = null;

  private getClient(): FC {
    if (!this.client) {
      this.client = new FirecrawlAppV1({ apiKey: config.firecrawl.apiKey });
    }
    return this.client;
  }

  // Tool 1 — discover all internal URLs on a site
  async mapSite(url: string): Promise<string[]> {
    logger.info('[FIRECRAWL] Mapping site', { url });
    try {
      const result = await this.getClient().mapUrl(url, {
        limit: 50,
        includeSubdomains: false,
      });
      const links = (result as { links?: string[] }).links ?? [];
      logger.info('[FIRECRAWL] Map complete', { url, linkCount: links.length });
      return links;
    } catch (err) {
      logger.warn('[FIRECRAWL] Map failed, falling back to homepage only', { url, err: String(err) });
      return [url];
    }
  }

  // Tool 2 — scrape up to 5 pages and return combined markdown
  async scrapePages(urls: string[]): Promise<string> {
    const targets = urls.slice(0, 5);
    logger.info('[FIRECRAWL] Scraping pages', { count: targets.length, urls: targets });

    const settled = await Promise.allSettled(
      targets.map((u) =>
        this.getClient().scrapeUrl(u, { formats: ['markdown'] })
      )
    );

    const parts: string[] = [];
    for (let i = 0; i < settled.length; i++) {
      const r = settled[i];
      const u = targets[i];
      if (r.status === 'fulfilled') {
        const md = (r.value as { markdown?: string }).markdown ?? '';
        if (md.length > 50) {
          parts.push(`### PAGE: ${u}\n\n${md.slice(0, 5_000)}`);
          logger.info('[FIRECRAWL] Scraped', { url: u, chars: md.length });
        }
      } else {
        logger.warn('[FIRECRAWL] Scrape failed', { url: u, err: String(r.reason) });
      }
    }

    return parts.join('\n\n---\n\n') || 'No content scraped.';
  }
}

export const firecrawlService = new FirecrawlService();
