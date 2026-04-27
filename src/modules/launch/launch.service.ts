import { v4 as uuidv4 } from 'uuid';
import { analysisQueue } from '../../queues/analysis.queue';
import { launchRepository } from '../../repositories/launch.repository';
import { config } from '../../config/index';
import { logger } from '../../config/logger';
import type { LaunchInput } from './launch.schema';

export interface LaunchResult {
  adId: string;
  campaignId: string;
  status: 'PENDING';
}

export class LaunchService {
  async launch(input: LaunchInput): Promise<LaunchResult> {
    const adId = uuidv4();
    const campaignId = uuidv4();

    await launchRepository.create({
      adId,
      campaignId,
      url: input.url,
      campaignName: input.campaignName,
      formats: input.formats,
      objective: input.objective,
      dailyBudget: input.dailyBudget,
      settings: {
        bidStrategy: input.bidStrategy,
        targeting: input.targeting,
        schedule: { startTime: input.schedule.startTime, endTime: input.schedule.endTime ?? null },
      },
    });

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

    return { adId, campaignId, status: 'PENDING' };
  }
}

export const launchService = new LaunchService();
