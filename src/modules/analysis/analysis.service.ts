import { v4 as uuidv4 } from 'uuid';
import { openaiAnalysisService } from '../../services/openai/openai.analysis.service';
import { cacheService } from '../../services/cache/cache.service';
import { validateUrl } from '../../utils/urlValidator';
import { NotFoundError } from '../../errors/NotFoundError';
import { logger } from '../../config/logger';
import { config } from '../../config/index';
import type { WebsiteAnalysis } from '../../types/models';

const ANALYSIS_TTL = 7 * 24 * 60 * 60;

function makeMockAnalysis(url: string): WebsiteAnalysis {
  return {
    id: uuidv4(),
    url,
    createdAt: new Date().toISOString(),
    brand: {
      name: 'Mock Brand',
      tagline: 'Quality you can trust',
      tone: 'professional',
      primaryColor: '#2563EB',
    },
    products: [
      {
        name: 'Flagship Product',
        description: 'The best product for modern consumers',
        keyFeatures: ['Fast', 'Reliable', 'Affordable'],
        priceRange: '$49 – $99',
      },
    ],
    audience: {
      ageRange: '25-45',
      interests: ['technology', 'productivity', 'innovation'],
      painPoints: ['wasted time', 'high costs'],
      demographics: ['urban professionals', 'small business owners'],
    },
    usps: ['Best in class quality', 'Fast delivery', '30-day money back'],
    keywords: ['quality', 'trusted', 'innovative', 'reliable'],
    adCopies: [
      {
        format: 'SINGLE_IMAGE',
        headlines: ['Discover Mock Brand', 'Quality You Can Trust', 'Try It Today'],
        descriptions: [
          'Experience the best flagship product on the market. Fast, reliable, and affordable.',
          'Join thousands of happy customers. 30-day money back guarantee.',
        ],
        ctas: ['SHOP_NOW', 'LEARN_MORE'],
        hashtags: ['#MockBrand', '#Quality', '#Innovation'],
      },
      {
        format: 'VIDEO',
        headlines: ['See It In Action', 'Transform Your Day', 'The Future Is Here'],
        descriptions: [
          'Watch how Mock Brand changes everything. Try risk-free for 30 days.',
        ],
        ctas: ['WATCH_MORE', 'SHOP_NOW'],
        hashtags: ['#MockBrand', '#Innovation'],
      },
    ],
  };
}

export class AnalysisService {
  async create(url: string): Promise<WebsiteAnalysis> {
    validateUrl(url);

    if (config.mockGeneration) {
      const analysis = makeMockAnalysis(url);
      await cacheService.set(`analysis:${analysis.id}`, analysis, ANALYSIS_TTL);
      logger.info('Mock analysis created', { analysisId: analysis.id, url });
      return analysis;
    }

    logger.info('Starting website analysis', { url });
    const analysis = await openaiAnalysisService.analyzeWebsite(url);

    await cacheService.set(`analysis:${analysis.id}`, analysis, ANALYSIS_TTL);
    logger.info('Analysis stored', { analysisId: analysis.id });

    return analysis;
  }

  async getById(id: string): Promise<WebsiteAnalysis> {
    const analysis = await cacheService.get<WebsiteAnalysis>(`analysis:${id}`);
    if (!analysis) throw new NotFoundError('Analysis', id);
    return analysis;
  }
}

export const analysisService = new AnalysisService();
