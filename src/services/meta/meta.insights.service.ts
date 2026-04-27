import { getMetaApi } from './meta.client';
import { cacheService } from '../cache/cache.service';
import { logger } from '../../config/logger';
import { ExternalServiceError } from '../../errors/ExternalServiceError';
import type { InsightMetric, MetricsSummary } from '../../types/models';

const INSIGHTS_CACHE_TTL = 900;

interface MetaInsightRow {
  date_start?: string;
  campaign_id?: string;
  adset_id?: string;
  ad_id?: string;
  impressions?: string;
  clicks?: string;
  unique_clicks?: string;
  spend?: string;
  reach?: string;
  frequency?: string;
  ctr?: string;
  cpc?: string;
  cpm?: string;
  cpp?: string;
  actions?: Array<{ action_type: string; value: string }>;
  action_values?: Array<{ action_type: string; value: string }>;
}

export class MetaInsightsService {
  async getCampaignInsights(
    metaCampaignId: string,
    since: string,
    until: string
  ): Promise<InsightMetric[]> {
    const cacheKey = `metrics:campaign:${metaCampaignId}:${since}:${until}`;

    return cacheService.getOrSet(
      cacheKey,
      async () => {
        logger.info('Fetching Meta campaign insights', { metaCampaignId, since, until });
        try {
          const sdk = getMetaApi();
          const { Campaign, AdsInsights } = sdk;

          const campaign = new Campaign(metaCampaignId);
          const insights = await campaign.getInsights(
            [
              AdsInsights.Fields.date_start,
              AdsInsights.Fields.impressions,
              AdsInsights.Fields.clicks,
              AdsInsights.Fields.unique_clicks,
              AdsInsights.Fields.spend,
              AdsInsights.Fields.reach,
              AdsInsights.Fields.frequency,
              AdsInsights.Fields.ctr,
              AdsInsights.Fields.cpc,
              AdsInsights.Fields.cpm,
              AdsInsights.Fields.cpp,
              AdsInsights.Fields.actions,
              AdsInsights.Fields.action_values,
            ],
            {
              time_range: { since, until },
              level: 'campaign',
            }
          ) as MetaInsightRow[];

          return insights.map((row) => this.normalizeInsight(row, metaCampaignId));
        } catch (err) {
          logger.error('Meta insights fetch failed', { metaCampaignId, err });
          throw new ExternalServiceError('Meta Insights', 'Failed to fetch campaign insights', {
            cause: err instanceof Error ? err : undefined,
          });
        }
      },
      INSIGHTS_CACHE_TTL
    );
  }

  async getAdInsights(
    metaAdId: string,
    since: string,
    until: string
  ): Promise<InsightMetric[]> {
    const cacheKey = `metrics:ad:${metaAdId}:${since}:${until}`;

    return cacheService.getOrSet(
      cacheKey,
      async () => {
        const sdk = getMetaApi();
        const { Ad, AdsInsights } = sdk;
        const ad = new Ad(metaAdId);

        const insights = await ad.getInsights(
          [
            AdsInsights.Fields.date_start,
            AdsInsights.Fields.campaign_id,
            AdsInsights.Fields.adset_id,
            AdsInsights.Fields.impressions,
            AdsInsights.Fields.clicks,
            AdsInsights.Fields.unique_clicks,
            AdsInsights.Fields.spend,
            AdsInsights.Fields.reach,
            AdsInsights.Fields.ctr,
            AdsInsights.Fields.cpc,
            AdsInsights.Fields.cpm,
            AdsInsights.Fields.actions,
          ],
          { time_range: { since, until }, level: 'ad' }
        ) as MetaInsightRow[];

        return insights.map((row) => this.normalizeInsight(row, row.campaign_id ?? ''));
      },
      INSIGHTS_CACHE_TTL
    );
  }

  async getAccountSummary(since: string, until: string): Promise<MetricsSummary> {
    const sdk = getMetaApi();
    const { AdAccount, AdsInsights } = sdk;
    const { config } = await import('../../config/index');
    const accountId = config.meta.adAccountId;

    const account = new AdAccount(accountId);
    const insights = await account.getInsights(
      [
        AdsInsights.Fields.campaign_id,
        AdsInsights.Fields.impressions,
        AdsInsights.Fields.clicks,
        AdsInsights.Fields.spend,
        AdsInsights.Fields.ctr,
        AdsInsights.Fields.cpm,
      ],
      { time_range: { since, until }, level: 'campaign' }
    ) as MetaInsightRow[];

    const totalSpend = insights.reduce((s, r) => s + parseFloat(r.spend ?? '0'), 0);
    const totalImpressions = insights.reduce((s, r) => s + parseInt(r.impressions ?? '0', 10), 0);
    const totalClicks = insights.reduce((s, r) => s + parseInt(r.clicks ?? '0', 10), 0);
    const avgCTR = totalImpressions > 0 ? (totalClicks / totalImpressions) * 100 : 0;
    const avgCPM = insights.length > 0
      ? insights.reduce((s, r) => s + parseFloat(r.cpm ?? '0'), 0) / insights.length
      : 0;

    const topCampaign = insights.sort(
      (a, b) => parseInt(b.clicks ?? '0', 10) - parseInt(a.clicks ?? '0', 10)
    )[0];

    return {
      dateRange: { since, until },
      totalCampaigns: insights.length,
      totalSpend,
      totalImpressions,
      totalClicks,
      averageCTR: Math.round(avgCTR * 100) / 100,
      averageCPM: Math.round(avgCPM * 100) / 100,
      topPerformingCampaignId: topCampaign?.campaign_id ?? null,
    };
  }

  private normalizeInsight(row: MetaInsightRow, campaignId: string): InsightMetric {
    const roasAction = row.action_values?.find((a) => a.action_type === 'purchase');
    const spend = parseFloat(row.spend ?? '0');
    const roas = roasAction && spend > 0 ? parseFloat(roasAction.value) / spend : null;

    return {
      date: row.date_start ?? '',
      campaignId,
      adSetId: row.adset_id ?? null,
      adId: row.ad_id ?? null,
      impressions: parseInt(row.impressions ?? '0', 10),
      clicks: parseInt(row.clicks ?? '0', 10),
      uniqueClicks: parseInt(row.unique_clicks ?? '0', 10),
      spend,
      reach: parseInt(row.reach ?? '0', 10),
      frequency: parseFloat(row.frequency ?? '0'),
      ctr: parseFloat(row.ctr ?? '0'),
      cpc: parseFloat(row.cpc ?? '0'),
      cpm: parseFloat(row.cpm ?? '0'),
      cpp: parseFloat(row.cpp ?? '0'),
      roas,
      actions: (row.actions ?? []).map((a) => ({
        actionType: a.action_type,
        value: a.value,
      })),
    };
  }
}

export const metaInsightsService = new MetaInsightsService();
