import { geminiService } from '../../services/gemini/gemini.service';
import { cacheService } from '../../services/cache/cache.service';
import { validateUrl } from '../../utils/urlValidator';
import { NotFoundError } from '../../errors/NotFoundError';
import { logger } from '../../config/logger';
import type { WebsiteAnalysis } from '../../types/models';

const ANALYSIS_TTL = 7 * 24 * 60 * 60;

export class AnalysisService {
  async create(url: string): Promise<WebsiteAnalysis> {
    validateUrl(url);

    logger.info('Starting website analysis', { url });
    const analysis = await geminiService.analyzeWebsite(url);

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
