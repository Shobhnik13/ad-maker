import { GoogleGenAI } from '@google/genai';
import { config } from '../../config/index';
import { logger } from '../../config/logger';
import { ExternalServiceError } from '../../errors/ExternalServiceError';
import type { WebsiteAnalysis, AdCopy, AdFormat } from '../../types/models';
import {
  websiteAnalysisPrompt,
  adCopyPrompt,
} from './gemini.prompts';
import { v4 as uuidv4 } from 'uuid';

const FORMATS: AdFormat[] = ['SINGLE_IMAGE', 'VIDEO', 'CAROUSEL'];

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

export class GeminiService {
  private client: GoogleGenAI;

  constructor() {
    this.client = new GoogleGenAI({ apiKey: config.gemini.apiKey });
  }

  async analyzeWebsite(url: string): Promise<WebsiteAnalysis> {
    logger.info('Analyzing website with Gemini', { url });

    try {
      const model = this.client.models;
      const response = await model.generateContent({
        model: config.gemini.model,
        contents: websiteAnalysisPrompt(url),
        config: {
          tools: [{ urlContext: {} }],
          temperature: 0.3,
        },
      });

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
      logger.error('Gemini website analysis failed', { url, err });
      throw new ExternalServiceError('Gemini', 'Website analysis failed', {
        cause: err instanceof Error ? err : undefined,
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

    const copies = await Promise.all(
      FORMATS.map((format) =>
        this.generateAdCopy(
          analysis.brand.name,
          productDescription,
          analysis.usps,
          audienceSummary,
          format
        )
      )
    );

    return copies;
  }

  async generateAdCopy(
    brandName: string,
    productDescription: string,
    usps: string[],
    audienceSummary: string,
    format: AdFormat
  ): Promise<AdCopy> {
    try {
      const response = await this.client.models.generateContent({
        model: config.gemini.model,
        contents: adCopyPrompt(brandName, productDescription, usps, audienceSummary, format),
        config: { temperature: 0.8 },
      });

      const text = response.text;
      if (!text) throw new Error('Empty response from Gemini');

      const cleaned = text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const raw = JSON.parse(cleaned) as RawAdCopy;

      return {
        format,
        headlines: raw.headlines?.slice(0, 5) ?? [],
        descriptions: raw.descriptions?.slice(0, 3) ?? [],
        ctas: (raw.ctas as AdCopy['ctas']) ?? ['LEARN_MORE'],
        hashtags: raw.hashtags?.slice(0, 5) ?? [],
      };
    } catch (err) {
      logger.error('Gemini ad copy generation failed', { format, err });
      throw new ExternalServiceError('Gemini', 'Ad copy generation failed', {
        cause: err instanceof Error ? err : undefined,
      });
    }
  }
}

export const geminiService = new GeminiService();
