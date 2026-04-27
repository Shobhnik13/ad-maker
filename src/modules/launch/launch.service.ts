import { v4 as uuidv4 } from 'uuid';
import { analysisQueue } from '../../queues/analysis.queue';
import { cacheService } from '../../services/cache/cache.service';
import { config } from '../../config/index';
import { logger } from '../../config/logger';
import type { LaunchInput } from './launch.schema';
import type { MetaCampaign } from '../../types/models';

const CAMPAIGN_TTL = 90 * 24 * 60 * 60;

export interface LaunchResult {
  adId: string;
  campaignId: string;
  status: 'PENDING';
  pollUrls: {
    ad: string;
    campaign: string;
  };
}

export class LaunchService {
  async launch(input: LaunchInput): Promise<LaunchResult> {
    const adId = uuidv4();
    const campaignId = uuidv4();
    const now = new Date().toISOString();
    const pageId = input.pageId ?? config.meta.pageId;
    const websiteUrl = input.websiteUrl ?? input.url;
    const includesImage = input.formats.includes('SINGLE_IMAGE');
    const includesVideo = input.formats.includes('VIDEO');

    const campaign: MetaCampaign = {
      id: campaignId,
      adId,
      name: input.campaignName,
      publishStatus: 'PENDING',
      createdAt: now,
      updatedAt: now,
      meta: {
        campaignId: null,
        adSetId: null,
        adId: null,
        creativeId: null,
        accountId: config.meta.adAccountId,
        status: null,
      },
      settings: {
        objective: input.objective,
        dailyBudget: input.dailyBudget,
        bidStrategy: input.bidStrategy,
        targeting: input.targeting,
        schedule: { startTime: input.schedule.startTime, endTime: input.schedule.endTime ?? null },
      },
    };

    await cacheService.set(`campaign:meta:${campaignId}`, campaign, CAMPAIGN_TTL);
    await cacheService.hset(`campaign:${campaignId}`, 'publishStatus', 'PENDING');
    if (websiteUrl) await cacheService.hset(`campaign:${campaignId}`, 'websiteUrl', websiteUrl);
    if (pageId) await cacheService.hset(`campaign:${campaignId}`, 'pageId', pageId);

    await cacheService.hset(`ad:${adId}`, 'status', 'PENDING');
    await cacheService.hset(`ad:${adId}`, 'analysisStatus', 'PENDING');
    await cacheService.hset(`ad:${adId}`, 'imageStatus', includesImage ? 'PENDING' : 'SKIPPED');
    await cacheService.hset(`ad:${adId}`, 'videoStatus', includesVideo ? 'PENDING' : 'SKIPPED');
    await cacheService.hset(`ad:${adId}`, 'formats', input.formats.join(','));
    await cacheService.hset(`ad:${adId}`, 'campaignId', campaignId);

    await analysisQueue.add('analyze-website', {
      adId,
      campaignId,
      url: input.url,
      formats: input.formats,
      imageOptions: { numImages: input.imageOptions.numImages ?? 1 },
      publishData: {
        internalCampaignId: campaignId,
        adId,
        metaAccountId: config.meta.adAccountId,
        campaignParams: { name: input.campaignName, objective: input.objective, status: 'PAUSED' },
        adSetParams: {
          name: `${input.campaignName} - Ad Set`,
          dailyBudget: input.dailyBudget,
          bidStrategy: input.bidStrategy,
          targeting: input.targeting,
          startTime: input.schedule.startTime,
          endTime: input.schedule.endTime ?? null,
        },
      },
    });

    logger.info('Launch queued', { adId, campaignId, url: input.url });

    return {
      adId,
      campaignId,
      status: 'PENDING',
      pollUrls: {
        ad: `/api/v1/ads/${adId}/status`,
        campaign: `/api/v1/campaigns/${campaignId}`,
      },
    };
  }
}

export const launchService = new LaunchService();
