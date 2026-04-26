import { v4 as uuidv4 } from 'uuid';
import { publishQueue } from '../../queues/publish.queue';
import { cacheService } from '../../services/cache/cache.service';
import { metaCampaignService } from '../../services/meta/meta.campaign.service';
import { config } from '../../config/index';
import { NotFoundError } from '../../errors/NotFoundError';
import { logger } from '../../config/logger';
import type { CreateCampaignInput, UpdateCampaignInput } from './campaigns.schema';
import type { MetaCampaign } from '../../types/models';

const CAMPAIGN_TTL = 90 * 24 * 60 * 60;

export class CampaignsService {
  async create(input: CreateCampaignInput): Promise<MetaCampaign> {
    const campaignId = uuidv4();
    const now = new Date().toISOString();

    const campaign: MetaCampaign = {
      id: campaignId,
      adId: input.adId,
      name: input.name,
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
        schedule: {
          startTime: input.schedule.startTime,
          endTime: input.schedule.endTime ?? null,
        },
      },
    };

    await cacheService.set(`campaign:meta:${campaignId}`, campaign, CAMPAIGN_TTL);
    await cacheService.hset(`campaign:${campaignId}`, 'publishStatus', 'PENDING');
    if (input.websiteUrl) {
      await cacheService.hset(`campaign:${campaignId}`, 'websiteUrl', input.websiteUrl);
    }
    if (input.pageId) {
      await cacheService.hset(`campaign:${campaignId}`, 'pageId', input.pageId);
    }

    await publishQueue.add('publish-campaign', {
      internalCampaignId: campaignId,
      adId: input.adId,
      metaAccountId: config.meta.adAccountId,
      campaignParams: {
        name: input.name,
        objective: input.objective,
        status: 'PAUSED',
      },
      adSetParams: {
        name: `${input.name} - Ad Set`,
        dailyBudget: input.dailyBudget,
        bidStrategy: input.bidStrategy,
        targeting: input.targeting,
        startTime: input.schedule.startTime,
        endTime: input.schedule.endTime ?? null,
      },
    });

    logger.info('Campaign publish job queued', { campaignId });

    return campaign;
  }

  async getById(campaignId: string): Promise<MetaCampaign> {
    const campaign = await cacheService.get<MetaCampaign>(`campaign:meta:${campaignId}`);
    if (!campaign) throw new NotFoundError('Campaign', campaignId);

    const liveData = await cacheService.hgetall(`campaign:${campaignId}`);
    if (liveData) {
      campaign.publishStatus = (liveData['publishStatus'] as MetaCampaign['publishStatus']) ?? campaign.publishStatus;
      campaign.updatedAt = new Date().toISOString();
      if (liveData['metaCampaignId']) campaign.meta.campaignId = liveData['metaCampaignId'];
      if (liveData['metaAdSetId']) campaign.meta.adSetId = liveData['metaAdSetId'];
      if (liveData['metaAdId']) campaign.meta.adId = liveData['metaAdId'];
      if (liveData['metaCreativeId']) campaign.meta.creativeId = liveData['metaCreativeId'];
      if (liveData['metaStatus']) campaign.meta.status = liveData['metaStatus'] as MetaCampaign['meta']['status'];
    }

    return campaign;
  }

  async updateStatus(campaignId: string, input: UpdateCampaignInput): Promise<MetaCampaign> {
    const campaign = await this.getById(campaignId);

    if (input.status && campaign.meta.campaignId) {
      await metaCampaignService.updateCampaignStatus(campaign.meta.campaignId, input.status);
      await cacheService.hset(`campaign:${campaignId}`, 'metaStatus', input.status);
    }

    return this.getById(campaignId);
  }
}

export const campaignsService = new CampaignsService();
