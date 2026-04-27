import { Worker } from 'bullmq';
import { redisConnection, QUEUE_NAMES } from '../queue.config';
import { metaCampaignService } from '../../services/meta/meta.campaign.service';
import { cacheService } from '../../services/cache/cache.service';
import { logger } from '../../config/logger';
import { config } from '../../config/index';
import type { MetaPublishJobData } from '../../types/jobs';
import type { GeneratedAd } from '../../types/models';
import type { Job } from 'bullmq';

async function processPublishJob(job: Job<MetaPublishJobData>): Promise<void> {
  const { internalCampaignId, adId } = job.data;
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

  //Create campaign
  if (!completed.includes('campaign') || !metaCampaignId) {
    metaCampaignId = await metaCampaignService.createCampaign(job.data.campaignParams);
    await cacheService.hset(`campaign:${internalCampaignId}`, 'metaCampaignId', metaCampaignId);
    await job.updateData({ ...job.data, completedSteps: [...completed, 'campaign'] });
    completed.push('campaign');
  }

  // Step 2: Create ad set
  if (!completed.includes('adset') || !metaAdSetId) {
    metaAdSetId = await metaCampaignService.createAdSet(metaCampaignId, job.data.adSetParams);
    await cacheService.hset(`campaign:${internalCampaignId}`, 'metaAdSetId', metaAdSetId);
    await job.updateData({ ...job.data, completedSteps: [...completed, 'adset'] });
    completed.push('adset');
  }

  // Step 3: Create ad creative
  if (!completed.includes('creative') || !metaCreativeId) {
    const adData = await cacheService.hgetall(`ad:${adId}`);
    const imageUrl = adData?.['selectedImageUrl'] ?? adData?.['imageUrl'] ?? null;
    const videoUrl = adData?.['selectedVideoUrl'] ?? adData?.['videoUrl'] ?? null;

    // Read ad copy from the ad metadata snapshot
    const adMeta = await cacheService.get<GeneratedAd>(`ad:meta:${adId}`);
    const headline = adMeta?.adCopy?.headlines?.[0] ?? 'Discover More';
    const description = adMeta?.adCopy?.descriptions?.[0] ?? 'Check us out today.';
    const websiteUrl = existing?.['websiteUrl'] ?? 'https://example.com';

    // pageId: from campaign creation request, then config default, then throw
    const pageId = existing?.['pageId'] ?? config.meta.pageId;
    if (!pageId) {
      throw new Error(
        'Meta Page ID is required for ad creative. Set META_PAGE_ID in .env or pass pageId in campaign request.'
      );
    }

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
    await job.updateData({ ...job.data, completedSteps: [...completed, 'creative'] });
    completed.push('creative');
  }

  // Step 4: Create ad
  if (!completed.includes('ad') || !metaAdId) {
    if (!metaAdSetId) throw new Error('metaAdSetId missing before createAd step');
    if (!metaCreativeId) throw new Error('metaCreativeId missing before createAd step');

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
    metaAdSetId,
    metaCreativeId,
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
      lockDuration: 120_000,
      lockRenewTime: 15_000,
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
