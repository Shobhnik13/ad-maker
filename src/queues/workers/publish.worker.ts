import { Worker } from 'bullmq';
import { redisConnection, QUEUE_NAMES } from '../queue.config';
import { metaCampaignService } from '../../services/meta/meta.campaign.service';
import { cacheService } from '../../services/cache/cache.service';
import { logger } from '../../config/logger';
import type { MetaPublishJobData } from '../../types/jobs';
import type { Job } from 'bullmq';

async function processPublishJob(job: Job<MetaPublishJobData>): Promise<void> {
  const { internalCampaignId, adId, metaAccountId } = job.data;
  const completed = job.data.completedSteps ?? [];

  logger.info('Processing Meta publish job', { internalCampaignId, adId });

  await cacheService.hset(`campaign:${internalCampaignId}`, 'publishStatus', 'PUBLISHING');

  let metaCampaignId: string | undefined;
  let metaAdSetId: string | undefined;
  let metaCreativeId: string | undefined;
  let metaAdId: string | undefined;

  const existing = await cacheService.hgetall(`campaign:${internalCampaignId}`);
  if (existing) {
    metaCampaignId = existing['metaCampaignId'];
    metaAdSetId = existing['metaAdSetId'];
    metaCreativeId = existing['metaCreativeId'];
    metaAdId = existing['metaAdId'];
  }

  if (!completed.includes('campaign') || !metaCampaignId) {
    metaCampaignId = await metaCampaignService.createCampaign(job.data.campaignParams);
    await cacheService.hset(`campaign:${internalCampaignId}`, 'metaCampaignId', metaCampaignId);
    await job.updateData({ ...job.data, completedSteps: [...completed, 'campaign'] });
  }

  if (!completed.includes('adset') || !metaAdSetId) {
    metaAdSetId = await metaCampaignService.createAdSet(metaCampaignId, job.data.adSetParams);
    await cacheService.hset(`campaign:${internalCampaignId}`, 'metaAdSetId', metaAdSetId);
    await job.updateData({ ...job.data, completedSteps: [...completed, 'campaign', 'adset'] });
  }

  if (!completed.includes('creative') || !metaCreativeId) {
    const adData = await cacheService.hgetall(`ad:${adId}`);
    const imageUrl = adData?.['selectedImageUrl'] ?? adData?.['imageUrl'] ?? null;
    const videoUrl = adData?.['selectedVideoUrl'] ?? adData?.['videoUrl'] ?? null;
    const adCopyRaw = await cacheService.get<{ headlines: string[]; descriptions: string[] }>(
      `analysis:adcopy:${adId}`
    );

    const headline = adCopyRaw?.headlines?.[0] ?? 'Discover More';
    const description = adCopyRaw?.descriptions?.[0] ?? 'Check us out today.';

    const websiteUrl = existing?.['websiteUrl'] ?? 'https://example.com';
    const pageId = existing?.['pageId'] ?? metaAccountId;

    metaCreativeId = await metaCampaignService.createAdCreative(
      pageId,
      imageUrl,
      videoUrl,
      headline,
      description,
      websiteUrl,
      'LEARN_MORE'
    );
    await cacheService.hset(`campaign:${internalCampaignId}`, 'metaCreativeId', metaCreativeId);
    await job.updateData({
      ...job.data,
      completedSteps: [...completed, 'campaign', 'adset', 'creative'],
    });
  }

  if (!completed.includes('ad') || !metaAdId) {
    metaAdId = await metaCampaignService.createAd(metaAdSetId, metaCreativeId, {
      name: job.data.campaignParams.name,
      status: 'ACTIVE',
    });
    await cacheService.hset(`campaign:${internalCampaignId}`, 'metaAdId', metaAdId);
  }

  await cacheService.hset(`campaign:${internalCampaignId}`, 'publishStatus', 'PUBLISHED');
  await cacheService.hset(`campaign:${internalCampaignId}`, 'metaStatus', 'ACTIVE');

  logger.info('Meta campaign published successfully', {
    internalCampaignId,
    metaCampaignId,
    metaAdId,
  });
}

export function startPublishWorker(): Worker<MetaPublishJobData> {
  const worker = new Worker<MetaPublishJobData>(
    QUEUE_NAMES.META_PUBLISH,
    processPublishJob,
    {
      connection: redisConnection,
      concurrency: 3,
    }
  );

  worker.on('completed', (job) => {
    logger.info('Publish worker job completed', {
      jobId: job.id,
      campaignId: job.data.internalCampaignId,
    });
  });

  worker.on('failed', (job, err) => {
    if (job) {
      cacheService
        .hset(`campaign:${job.data.internalCampaignId}`, 'publishStatus', 'FAILED')
        .catch(() => undefined);
    }
    logger.error('Publish worker job failed', {
      jobId: job?.id,
      campaignId: job?.data.internalCampaignId,
      err: err.message,
    });
  });

  logger.info('Publish worker started');
  return worker;
}
