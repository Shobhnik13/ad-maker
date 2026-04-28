import Parallel from 'parallel-web';
import { config } from '../../config/index';
import { logger } from '../../config/logger';
import { ExternalServiceError } from '../../errors/ExternalServiceError';

const EXTRACTION_OBJECTIVE = `Extract comprehensive brand intelligence from this website specifically for creating highly converting paid social media advertisements (image and video formats).

You must read the full page content. Extract the actual copy, quotes, and language used — do not paraphrase or invent.

Extract ALL of the following:
- Brand identity: exact company name, tagline/slogan (verbatim), tone of voice, brand colors, brand story/mission
- Every product and service: full descriptions, features, benefits, pricing, guarantees (exact wording)
- Target audience: age range, gender, interests, demographics, lifestyle context
- Pain points explicitly addressed on the site (exact language used)
- Aspirations and transformation promises the brand makes (exact language)
- Unique selling propositions and differentiators (verbatim from site)
- Social proof: every customer testimonial quote (exact), star ratings, review counts, press logos, stats like "10,000+ customers"
- Offer mechanics: discount amounts (exact), guarantee language (exact), free shipping thresholds, urgency copy like "limited time" or "only X left"
- Emotional hooks: fear-based language, aspiration language, identity statements like "for people who refuse to settle", outcome promises like "see results in 7 days"
- Every CTA button text found on the page
- Visual intelligence: precise product appearance (colors, shape, material, texture, packaging), the most compelling ad scene for this product, ideal customer visual profile
- Any competitors mentioned or implied`;

export class ParallelService {
  private client: Parallel | null = null;

  private getClient(): Parallel {
    if (!this.client) {
      this.client = new Parallel({ apiKey: config.parallel.apiKey });
    }
    return this.client;
  }

  async extractWebsite(url: string): Promise<string> {
    if (!config.parallel.apiKey) {
      throw new Error('PARALLEL_API_KEY not configured');
    }

    logger.info('Starting Parallel.ai Extract API', { url });

    try {
      const result = await this.getClient().extract({
        urls: [url],
        objective: EXTRACTION_OBJECTIVE,
        advanced_settings: { full_content: true },
      });

      const page = result.results?.[0];
      if (!page) {
        throw new Error('No results returned from Parallel.ai Extract');
      }

      const fullContent: string = (page as { full_content?: string }).full_content ?? '';
      const excerpts: string = Array.isArray((page as { excerpts?: unknown[] }).excerpts)
        ? ((page as { excerpts: unknown[] }).excerpts as string[]).join('\n\n')
        : '';

      const combined = [fullContent, excerpts].filter(Boolean).join('\n\n---\n\n');

      logger.info('Parallel.ai extraction complete', { url, chars: combined.length });

      return combined.slice(0, 20_000);
    } catch (err) {
      logger.error('Parallel.ai extraction failed', { url, err: String(err) });
      throw new ExternalServiceError('Parallel.ai', 'Website extraction failed', {
        cause: err instanceof Error ? err : new Error(String(err)),
      });
    }
  }
}

export const parallelService = new ParallelService();
