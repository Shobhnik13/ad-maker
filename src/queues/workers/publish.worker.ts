import { Worker } from 'bullmq';
import { redisConnection, QUEUE_NAMES } from '../queue.config';
import { metaCampaignService } from '../../services/meta/meta.campaign.service';
import { launchRepository } from '../../repositories/launch.repository';
import { logger } from '../../config/logger';
import { config } from '../../config/index';
import type { MetaPublishJobData } from '../../types/jobs';
import type { Job } from 'bullmq';

async function processPublishJob(job: Job<MetaPublishJobData>): Promise<void> {
  const { internalCampaignId, adId } = job.data;
  const completed = job.data.completedSteps ?? [];

  logger.info('Processing Meta publish job', { internalCampaignId, adId });

  await launchRepository.updateStep(adId, 'campaign', { status: 'PUBLISHING', startedAt: new Date() });

  const launch = await launchRepository.findByAdId(adId);
  if (!launch) throw new Error(`Launch doc not found for adId ${adId}`);

  let metaCampaignId: string | undefined = launch.metaIds?.metaCampaignId ?? undefined;
  let metaAdSetId: string | undefined = launch.metaIds?.metaAdSetId ?? undefined;
  let metaCreativeId: string | undefined = launch.metaIds?.metaCreativeId ?? undefined;
  let metaAdId: string | undefined = launch.metaIds?.metaAdId ?? undefined;

  if (!completed.includes('campaign') || !metaCampaignId) {
    metaCampaignId = await metaCampaignService.createCampaign(job.data.campaignParams);
    await launchRepository.updateMetaIds(adId, { metaCampaignId });
    await job.updateData({ ...job.data, completedSteps: [...completed, 'campaign'] });
    completed.push('campaign');
  }

  if (!completed.includes('adset') || !metaAdSetId) {
    metaAdSetId = await metaCampaignService.createAdSet(metaCampaignId!, job.data.adSetParams);
    await launchRepository.updateMetaIds(adId, { metaAdSetId });
    await job.updateData({ ...job.data, completedSteps: [...completed, 'adset'] });
    completed.push('adset');
  }

  if (!completed.includes('creative') || !metaCreativeId) {
    const imageUrl = launch.steps.image?.urls?.[0] ?? null;
    const videoUrl = launch.steps.video?.url ?? null;
    const headline = launch.adCopy?.headlines?.[0] ?? 'Discover More';
    const description = launch.adCopy?.descriptions?.[0] ?? 'Check us out today.';
    const websiteUrl = launch.url ?? 'https://example.com';
    const pageId = config.meta.pageId;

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
    await launchRepository.updateMetaIds(adId, { metaCreativeId });
    await job.updateData({ ...job.data, completedSteps: [...completed, 'creative'] });
    completed.push('creative');
  }

  if (!completed.includes('ad') || !metaAdId) {
    if (!metaAdSetId) throw new Error('metaAdSetId missing before createAd step');
    if (!metaCreativeId) throw new Error('metaCreativeId missing before createAd step');

    metaAdId = await metaCampaignService.createAd(metaAdSetId, metaCreativeId, {
      name: job.data.campaignParams.name,
      status: 'ACTIVE',
    });
    await launchRepository.updateMetaIds(adId, { metaAdId });
  }

  await launchRepository.updateStep(adId, 'campaign', { status: 'PUBLISHED', completedAt: new Date() });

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

  worker.on('failed', async (job, err) => {
    logger.error('Publish worker job failed', { jobId: job?.id, campaignId: job?.data.internalCampaignId, err: err.message, attempt: job?.attemptsMade });
    const isFinal = job && job.attemptsMade >= (job.opts.attempts ?? 1);
    if (isFinal && job.data.adId) {
      await launchRepository
        .updateStep(job.data.adId, 'campaign', { status: 'FAILED', error: err.message })
        .catch(() => undefined);
    }
  });

  logger.info('Publish worker started');
  return worker;
}
