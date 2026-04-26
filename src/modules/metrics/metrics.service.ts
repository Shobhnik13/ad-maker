import { metaInsightsService } from '../../services/meta/meta.insights.service';
import { cacheService } from '../../services/cache/cache.service';
import { NotFoundError } from '../../errors/NotFoundError';
import type { InsightMetric, MetricsSummary } from '../../types/models';

export class MetricsService {
  async getCampaignMetrics(
    internalCampaignId: string,
    since: string,
    until: string
  ): Promise<InsightMetric[]> {
    const liveData = await cacheService.hgetall(`campaign:${internalCampaignId}`);
    if (!liveData) throw new NotFoundError('Campaign', internalCampaignId);

    const metaCampaignId = liveData['metaCampaignId'];
    if (!metaCampaignId) {
      return [];
    }

    return metaInsightsService.getCampaignInsights(metaCampaignId, since, until);
  }

  async getAdMetrics(
    internalAdId: string,
    since: string,
    until: string
  ): Promise<InsightMetric[]> {
    const liveData = await cacheService.hgetall(`ad:${internalAdId}`);
    if (!liveData) throw new NotFoundError('Ad', internalAdId);

    const metaAdId = liveData['metaAdId'];
    if (!metaAdId) return [];

    return metaInsightsService.getAdInsights(metaAdId, since, until);
  }

  async getSummary(since: string, until: string): Promise<MetricsSummary> {
    return metaInsightsService.getAccountSummary(since, until);
  }
}

export const metricsService = new MetricsService();
