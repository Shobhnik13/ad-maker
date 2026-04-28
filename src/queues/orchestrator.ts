import { getRedis } from '../config/redis';
// import { publishQueue } from './publish.queue';
import { launchRepository } from '../repositories/launch.repository';
import { logger } from '../config/logger';
import type { MetaPublishJobData } from '../types/jobs';

export async function tryQueuePublish(adId: string): Promise<void> {
  const redis = getRedis();

  const launch = await launchRepository.findByAdId(adId);
  if (!launch) {
    logger.info('Launch doc not found, skipping publish', { adId });
    return;
  }

  const { steps } = launch;
  const TERMINAL = ['COMPLETED', 'SKIPPED', 'FAILED'];

  const imageDone = steps.image === null || TERMINAL.includes(steps.image.status);
  const videoDone = steps.video === null || TERMINAL.includes(steps.video.status);

  if (!imageDone || !videoDone) {
    logger.info('Ad not fully ready yet, skipping publish queue', {
      adId,
      imageStatus: steps.image?.status,
      videoStatus: steps.video?.status,
    });
    return;
  }

  // SETNX: only the first caller gets 1 — prevents duplicate publish jobs
  const claimed = await redis.setnx(`ad:publish-lock:${adId}`, '1');
  if (claimed === 0) {
    logger.info('Publish job already queued by other worker', { adId });
    return;
  }
  await redis.expire(`ad:publish-lock:${adId}`, 86400);

  // Build publish job data from the MongoDB doc
  const jobData: MetaPublishJobData = {
    internalCampaignId: launch.campaignId,
    adId,
    metaAccountId: launch.metaIds?.metaCampaignId ?? '',
    campaignParams: {
      name: launch.campaignName,
      objective: launch.objective,
      status: 'PAUSED',
    },
    adSetParams: {
      name: `${launch.campaignName} - Ad Set`,
      dailyBudget: launch.dailyBudget,
      bidStrategy: launch.settings?.bidStrategy ?? 'LOWEST_COST_WITHOUT_CAP',
      targeting: (launch.settings?.targeting as import('../types/models').MetaTargeting) ?? { ageMin: 18, ageMax: 65, genders: [1, 2], geoLocations: { countries: ['US'] } },
      startTime: launch.settings?.schedule?.startTime ?? new Date().toISOString(),
      endTime: launch.settings?.schedule?.endTime ?? null,
    },
  };

  // await publishQueue.add('publish-campaign', jobData);
  logger.info('SKIPPING PUBLISHING AS IT IS NOT IN THIS VERSION...', { adId, campaignId: jobData.internalCampaignId });
}
