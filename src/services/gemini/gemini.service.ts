import { GoogleGenAI } from '@google/genai';
import { config } from '../../config/index';
import { logger } from '../../config/logger';
import { ExternalServiceError } from '../../errors/ExternalServiceError';
import type { WebsiteAnalysis, AdCopy, AdFormat } from '../../types/models';
import { websiteAnalysisPrompt, allAdCopiesPrompt, geminiImagePromptRequest, geminiVideoPromptRequest } from './gemini.prompts';
import type { BrandContext } from '../../types/jobs';
import { v4 as uuidv4 } from 'uuid';

interface RawAnalysis {
  brand: WebsiteAnalysis['brand'];
  products: WebsiteAnalysis['products'];
  audience: WebsiteAnalysis['audience'];
  usps: string[];
  keywords: string[];
}

interface RawAdCopy {
  headlines: string[];
  descriptions: string[];
  ctas: string[];
  hashtags: string[];
}

function serializeError(err: unknown): Record<string, unknown> {
  if (err instanceof Error) {
    return {
      message: err.message,
      name: err.name,
      stack: err.stack?.split('\n')[0],
      ...Object.fromEntries(
        Object.entries(err as unknown as Record<string, unknown>).filter(
          ([k]) => !['message', 'name', 'stack'].includes(k)
        )
      ),
    };
  }
  try {
    return { raw: JSON.stringify(err) };
  } catch {
    return { raw: String(err) };
  }
}

function extract429DelayMs(err: unknown): number | null {
  if (!(err instanceof Error)) return null;
  try {
    // Error message contains the JSON body from Google API
    const body = JSON.parse(err.message) as { error?: { details?: Array<{ retryDelay?: string }> } };
    const retryDelay = body?.error?.details?.find((d) => d.retryDelay)?.retryDelay;
    if (retryDelay) {
      const seconds = parseFloat(retryDelay.replace('s', ''));
      return Math.ceil(seconds * 1000) + 500; // add 500ms buffer
    }
  } catch { /* not parseable */ }
  return null;
}

function is429(err: unknown): boolean {
  if (err instanceof Error) {
    const e = err as Error & { status?: number };
    return e.status === 429 || err.message.includes('"code":429');
  }
  return false;
}

async function withRetry<T>(fn: () => Promise<T>, label: string, maxRetries = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (is429(err) && attempt < maxRetries) {
        const delayMs = extract429DelayMs(err) ?? Math.min(15_000 * 2 ** attempt, 60_000);
        logger.warn(`Gemini 429 on ${label}, retrying in ${delayMs}ms`, { attempt: attempt + 1 });
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

export class GeminiService {
  private client: GoogleGenAI;

  constructor() {
    this.client = new GoogleGenAI({ apiKey: "AIzaSyDMibNjOSPKSN-NKOhltUmrOanCF4Cspe4" });
  }

  async analyzeWebsite(url: string): Promise<WebsiteAnalysis> {
    logger.info('Analyzing website with Gemini', { url, model: config.gemini.model });

    try {
      const response = await withRetry(() =>
        this.client.models.generateContent({
          model: config.gemini.model,
          contents: websiteAnalysisPrompt(url),
          config: {
            tools: [{ urlContext: {} }],
            temperature: 0.3,
          },
        }), 'analyzeWebsite'
      );

      const text = response.text;
      if (!text) throw new Error('Empty response from Gemini');

      const cleaned = text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const raw = JSON.parse(cleaned) as RawAnalysis;

      const adCopies = await this.generateAllAdCopies(raw);

      return {
        id: uuidv4(),
        url,
        createdAt: new Date().toISOString(),
        brand: raw.brand,
        products: raw.products ?? [],
        audience: raw.audience,
        usps: raw.usps ?? [],
        keywords: raw.keywords ?? [],
        adCopies,
      };
    } catch (err) {
      logger.error('Gemini website analysis failed', { url, err: serializeError(err) });
      throw new ExternalServiceError('Gemini', 'Website analysis failed', {
        cause: err instanceof Error ? err : new Error(String(err)),
      });
    }
  }

  private async generateAllAdCopies(analysis: RawAnalysis): Promise<AdCopy[]> {
    const audienceSummary = [
      analysis.audience.ageRange ?? '',
      ...analysis.audience.interests.slice(0, 3),
      ...analysis.audience.demographics.slice(0, 2),
    ]
      .filter(Boolean)
      .join(', ');

    const primaryProduct = analysis.products[0];
    const productDescription = primaryProduct 
      ? `${primaryProduct.name}: ${primaryProduct.description}`
      : analysis.brand.name;

    // Single call for all 3 formats instead of 3 parallel calls
    const response = await withRetry(() =>
      this.client.models.generateContent({
        model: config.gemini.model,
        contents: allAdCopiesPrompt(analysis.brand.name, productDescription, analysis.usps, audienceSummary),
        config: { temperature: 0.8 },
      }), 'generateAllAdCopies'
    );

    const text = response.text;
    if (!text) throw new Error('Empty ad copy response from Gemini');

    const cleaned = text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const raw = JSON.parse(cleaned) as Record<AdFormat, RawAdCopy>;

    return (['SINGLE_IMAGE', 'VIDEO'] as AdFormat[]).map((format) => {
      const copy = raw[format] ?? {};
      return {
        format,
        headlines: (copy.headlines ?? []).slice(0, 5),
        descriptions: (copy.descriptions ?? []).slice(0, 3),
        ctas: (copy.ctas as AdCopy['ctas']) ?? ['LEARN_MORE'],
        hashtags: (copy.hashtags ?? []).slice(0, 5),
      };
    });
  }

  async generateImagePrompt(brand: BrandContext, adCopy: { headline: string; description: string }): Promise<string> {
    try {
      const response = await withRetry(() =>
        this.client.models.generateContent({
          model: config.gemini.model,
          contents: geminiImagePromptRequest(brand, adCopy),
          config: { temperature: 0.7 },
        }), 'generateImagePrompt'
      );
      const text = response.text?.trim();
      if (!text) throw new Error('Empty response from Gemini');
      logger.info('Gemini image prompt generated', { brand: brand.name, prompt: text.slice(0, 120) });
      return text;
    } catch (err) {
      logger.warn('Gemini image prompt failed, using fallback', { err: serializeError(err) });
      const visualStyle = brand.tone === 'luxury' ? 'dark moody editorial' : brand.tone === 'playful' ? 'vibrant energetic' : 'clean professional';
      return `${visualStyle} advertisement photograph for ${brand.name}. ${adCopy.headline}. ${adCopy.description}. Commercial product photography, dramatic lighting, high detail, 4K quality, suitable for social media.`;
    }
  }

  async generateVideoPrompt(brand: BrandContext, adCopy: { headline: string; description: string }, duration: number): Promise<string> {
    try {
      const response = await withRetry(() =>
        this.client.models.generateContent({
          model: config.gemini.model,
          contents: geminiVideoPromptRequest(brand, adCopy, duration),
          config: { temperature: 0.7 },
        }), 'generateVideoPrompt'
      );
      const text = response.text?.trim();
      if (!text) throw new Error('Empty response from Gemini');
      logger.info('Gemini video prompt generated', { brand: brand.name, prompt: text.slice(0, 120) });
      return text;
    } catch (err) {
      logger.warn('Gemini video prompt failed, using fallback', { err: serializeError(err) });
      return `Short commercial advertisement for ${brand.name}. ${adCopy.headline}. Dynamic camera movement reveals the product, smooth dolly shot, cinematic color grade, professional lighting. Ends on clean brand moment. ${duration} seconds, social media format.`;
    }
  }
}

export const geminiService = new GeminiService();
