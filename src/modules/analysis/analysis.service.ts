import { v4 as uuidv4 } from 'uuid';
import { openaiAgentService } from '../../services/openai/agent';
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
    agentPrompts: {
      competitors: [],
      imagePrompt: 'Candid iPhone shot of hands holding a sleek black product box on a kitchen counter, warm morning window light, slight grain, no text, no logos.',
      videoPrompt: '10-second 9:16 TikTok UGC ad. Creator looks directly at camera with excited wide eyes, holds product up. Real home setting, ring light, fast cuts.',
      adScript: {
        hook: "Wait — I was NOT expecting this.",
        problem: "I wasted so much money on products that never worked.",
        reveal: "Then I found Mock Brand and honestly look at these results.",
        proof: "Three weeks in and the difference is unreal.",
        cta: "Link's in the bio. Thank me later.",
        fullScript: "Wait — I was NOT expecting this. I wasted so much money on products that never worked. Then I found Mock Brand and honestly look at these results. Three weeks in and the difference is unreal. Link's in the bio. Thank me later.",
      },
    },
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

    logger.info('[ANALYSIS] Starting GPT agent analysis', { url });
    const analysis = await openaiAgentService.runAnalysis(url);

    await cacheService.set(`analysis:${analysis.id}`, analysis, ANALYSIS_TTL);
    logger.info('[ANALYSIS] Analysis stored', {
      analysisId: analysis.id,
      brand: analysis.brand.name,
      competitors: analysis.agentPrompts?.competitors ?? [],
      hasImagePrompt: !!analysis.agentPrompts?.imagePrompt,
      hasVideoPrompt: !!analysis.agentPrompts?.videoPrompt,
      hasScript: !!analysis.agentPrompts?.adScript?.fullScript,
    });

    return analysis;
  }

  async getById(id: string): Promise<WebsiteAnalysis> {
    const analysis = await cacheService.get<WebsiteAnalysis>(`analysis:${id}`);
    if (!analysis) throw new NotFoundError('Analysis', id);
    return analysis;
  }
}

export const analysisService = new AnalysisService();
