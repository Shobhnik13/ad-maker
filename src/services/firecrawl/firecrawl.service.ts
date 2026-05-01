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

  // Extract the best available product image from the website
  async getProductImage(url: string): Promise<string | null> {
    logger.info('[FIRECRAWL] Extracting product image', { url });
    try {
      const result = await this.getClient().scrapeUrl(url, {
        formats: ['html', 'markdown'] as never,
        onlyMainContent: false,
      });
      const html = (result as { html?: string }).html ?? '';
      const markdown = (result as { markdown?: string }).markdown ?? '';

      const candidates: string[] = [];

      // 1. og:image (both attribute orders)
      const og1 = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)?.[1];
      const og2 = html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i)?.[1];
      if (og1) candidates.push(og1);
      if (og2 && og2 !== og1) candidates.push(og2);

      // 2. twitter:image
      const tw1 = html.match(/<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i)?.[1];
      const tw2 = html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:image["']/i)?.[1];
      if (tw1) candidates.push(tw1);
      if (tw2 && tw2 !== tw1) candidates.push(tw2);

      // 3. Shopify CDN product images (most reliable for Shopify stores)
      for (const m of html.matchAll(/https:\/\/cdn\.shopify\.com\/s\/files\/[^"'\s)>]+\.(?:jpg|jpeg|png|webp)/gi)) {
        if (m[0] && !m[0].includes('_icon') && !m[0].includes('_thumb') && !m[0].includes('_small')) {
          candidates.push(m[0]);
        }
      }

      // 4. Markdown image URLs (absolute, non-SVG)
      for (const m of markdown.matchAll(/!\[.*?\]\((https:\/\/[^)\s]+\.(?:jpg|jpeg|png|webp))[^)]*\)/gi)) {
        if (m[1]) candidates.push(m[1]);
      }

      // 5. Any large img src not a data URI or icon
      for (const m of html.matchAll(/<img[^>]+src=["'](https:\/\/[^"']+\.(?:jpg|jpeg|png|webp))[^"']*["']/gi)) {
        if (m[1] && !/icon|logo|flag|avatar|sprite|pixel|1x1/i.test(m[1])) candidates.push(m[1]);
      }

      // Deduplicate and pick first valid absolute URL
      const seen = new Set<string>();
      for (const c of candidates) {
        const clean = c.split('?')[0] ?? c; // strip query params for dedup
        if (!seen.has(clean) && c.startsWith('http')) {
          seen.add(clean);
          logger.info('[FIRECRAWL] Product image found', { url, imgUrl: c.slice(0, 100) });
          return c;
        }
      }

      logger.warn('[FIRECRAWL] No product image found', { url });
      return null;
    } catch (err) {
      logger.warn('[FIRECRAWL] Product image extraction failed', { url, err: String(err) });
      return null;
    }
  }

  // Screenshot key pages — rendered pixel-perfect by firecrawl, passed to GPT-4o vision
  async getScreenshots(url: string): Promise<string[]> {
    logger.info('[FIRECRAWL] Taking website screenshots', { url });

    const base = url.replace(/\/$/, '');

    // Large set of common paths — covers SaaS, DTC, e-commerce, extensions, agencies, portfolios
    const COMMON_PATHS = [
      // Product & shop
      '/product', '/products', '/shop', '/store', '/buy', '/order', '/item', '/items',
      '/collection', '/collections', '/category', '/categories', '/catalogue', '/catalog',
      '/shop-all', '/all-products', '/our-products', '/the-product', '/product-page',
      // SaaS / tech
      '/features', '/feature', '/pricing', '/price', '/plans', '/plan',
      '/how-it-works', '/how-it-work', '/howitworks', '/how', '/tour', '/demo',
      '/overview', '/solution', '/solutions', '/platform', '/product-tour',
      '/get-started', '/start', '/try', '/try-free', '/sign-up', '/signup',
      // About & company
      '/about', '/about-us', '/aboutus', '/our-story', '/story', '/mission',
      '/team', '/careers', '/jobs', '/contact', '/contact-us',
      // Social proof
      '/testimonials', '/testimonial', '/reviews', '/review', '/customers',
      '/customer-stories', '/case-studies', '/case-study', '/success-stories',
      '/results', '/wall-of-love', '/love',
      // Benefits & content
      '/benefits', '/benefit', '/ingredients', '/why-us', '/why', '/compare',
      '/comparison', '/vs', '/services', '/service', '/work', '/portfolio',
      '/blog', '/resources', '/learn', '/faq', '/help',
      // Hash routes (SPAs — React, Vue, Angular, etc.)
      '/#features', '/#feature', '/#dialer', '/#sequences', '/#pricing', '/#plans',
      '/#how-it-works', '/#how', '/#howitworks', '/#tour', '/#demo',
      '/#about', '/#about-us', '/#our-story', '/#mission',
      '/#testimonials', '/#testimonial', '/#reviews', '/#review',
      '/#customers', '/#results', '/#benefits', '/#why', '/#why-us',
      '/#product', '/#products', '/#shop', '/#services', '/#contact',
      '/#team', '/#faq', '/#portfolio', '/#work', '/#case-studies',
      '/#solutions', '/#platform', '/#get-started', '/#start', '/#try',
    ];

    let targets: string[] = [url];

    // Try map first — gives real discovered links
    const allLinks = await this.mapSite(url).catch(() => [] as string[]);

    if (allLinks.length > 1) {
      const richLinks = allLinks
        .filter((l) => l !== url && /\/(product|shop|store|buy|item|collection|category|feature|pricing|about|how|solution|benefit|result|ingredient|tour|demo|service|customer|case|testimonial|review|why|start|try|get|plan|compare|pricing|overview|platform)/i.test(l))
        .slice(0, 2);
      targets = [url, ...richLinks].slice(0, 3);
      logger.info('[FIRECRAWL] Screenshot targets from map', { targets });
    } else {
      // Map failed — probe the big common-paths list in parallel, take first 2 that return a screenshot
      logger.info('[FIRECRAWL] Map unavailable — probing common paths', { base, total: COMMON_PATHS.length });

      const probeResults = await Promise.allSettled(
        COMMON_PATHS.map(async (path) => {
          const candidate = `${base}${path}`;
          const result = await this.getClient().scrapeUrl(candidate, { formats: ['screenshot'] as never }).catch(() => null);
          const shot = (result as { screenshot?: string } | null)?.screenshot;
          if (!shot) throw new Error('no screenshot');
          return { url: candidate, shot };
        })
      );

      const found = probeResults
        .filter((r): r is PromiseFulfilledResult<{ url: string; shot: string }> => r.status === 'fulfilled')
        .map((r) => r.value)
        .slice(0, 2);

      logger.info('[FIRECRAWL] Common path probe done', { found: found.length, paths: found.map((f) => f.url) });

      if (found.length > 0) {
        // Grab homepage screenshot then merge with probe results
        const homepageResult = await this.getClient().scrapeUrl(url, { formats: ['screenshot'] as never }).catch(() => null);
        const homepageShot = (homepageResult as { screenshot?: string } | null)?.screenshot;
        const shots = [
          ...(homepageShot ? [homepageShot] : []),
          ...found.map((f) => f.shot),
        ].slice(0, 3);
        logger.info('[FIRECRAWL] Screenshots done (probe path)', { count: shots.length });
        return shots;
      }

      // Nothing extra found — homepage only (image worker will reuse it across slots)
      targets = [url];
      logger.info('[FIRECRAWL] No additional pages found — homepage only', { url });
    }

    const results = await Promise.allSettled(
      targets.map(async (target) => {
        const result = await this.getClient().scrapeUrl(target, { formats: ['screenshot'] as never });
        const shot = (result as { screenshot?: string }).screenshot;
        if (!shot) throw new Error('No screenshot returned');
        logger.info('[FIRECRAWL] Screenshot captured', { url: target, chars: shot.length });
        return shot;
      })
    );

    const screenshots = results
      .filter((r): r is PromiseFulfilledResult<string> => r.status === 'fulfilled')
      .map((r) => r.value);

    logger.info('[FIRECRAWL] Screenshots done', { count: screenshots.length, of: targets.length });
    return screenshots;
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
