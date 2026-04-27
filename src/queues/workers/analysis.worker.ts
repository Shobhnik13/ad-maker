import { Worker } from 'bullmq';
import { v4 as uuidv4 } from 'uuid';
import { redisConnection, QUEUE_NAMES } from '../queue.config';
import { analysisService } from '../../modules/analysis/analysis.service';
import { imageQueue } from '../image.queue';
import { videoQueue } from '../video.queue';
import { cacheService } from '../../services/cache/cache.service';
import { tryQueuePublish } from '../orchestrator';
import { logger } from '../../config/logger';
import type { AnalysisJobData, BrandContext } from '../../types/jobs';
import type { GeneratedAd } from '../../types/models';
import type { Job } from 'bullmq';

const AD_TTL = 30 * 24 * 60 * 60;

async function processAnalysisJob(job: Job<AnalysisJobData>): Promise<void> {
  const { adId, campaignId, url, formats, imageOptions, publishData } = job.data;

  logger.info('Starting analysis job', { adId, url });
  await cacheService.hset(`ad:${adId}`, 'analysisStatus', 'PROCESSING');

  const analysis = await analysisService.create(url);

  await cacheService.hset(`ad:${adId}`, 'analysisId', analysis.id);
  await cacheService.hset(`ad:${adId}`, 'analysisStatus', 'COMPLETED');

  const primaryProduct = analysis.products[0];
  const brandContext: BrandContext = {
    name: analysis.brand.name,
    tagline: analysis.brand.tagline,
    tone: analysis.brand.tone,
    primaryColor: analysis.brand.primaryColor,
    usps: analysis.usps,
    keywords: analysis.keywords,
    primaryProduct: primaryProduct
      ? `${primaryProduct.name}: ${primaryProduct.description}`
      : null,
    audience: [
      analysis.audience.ageRange,
      ...analysis.audience.interests.slice(0, 3),
      ...analysis.audience.demographics.slice(0, 2),
    ]
      .filter(Boolean)
      .join(', '),
  };

  const imageAdCopy = analysis.adCopies.find((c) => c.format === 'SINGLE_IMAGE') ?? analysis.adCopies[0];
  const videoAdCopy = analysis.adCopies.find((c) => c.format === 'VIDEO') ?? analysis.adCopies[0];
  const includesImage = formats.includes('SINGLE_IMAGE');
  const includesVideo = formats.includes('VIDEO');
  const now = new Date().toISOString();

  const imageJobs: GeneratedAd['imageJobs'] = [];
  const videoJobs: GeneratedAd['videoJobs'] = [];

  if (includesImage && imageAdCopy) {
    const jobId = uuidv4();
    await imageQueue.add(
      'generate-image',
      {
        adId,
        analysisId: analysis.id,
        adCopy: imageAdCopy,
        brandContext,
        imageOptions: { width: 1024, height: 1024, numImages: imageOptions.numImages, guidanceScale: 3.5 },
      },
      { jobId }
    );
    imageJobs.push({ jobId, falRequestId: null, status: 'PENDING', imageUrl: null, thumbnailUrl: null, seed: null });
  }

  if (includesVideo && videoAdCopy) {
    const jobId = uuidv4();
    await videoQueue.add(
      'generate-video',
      {
        adId,
        analysisId: analysis.id,
        adCopy: videoAdCopy,
        brandContext,
        videoOptions: { duration: 5, aspectRatio: '16:9' },
      },
      { jobId }
    );
    videoJobs.push({ jobId, falRequestId: null, status: 'PENDING', videoUrl: null, thumbnailUrl: null, durationSeconds: null });
  }

  const ad: GeneratedAd = {
    id: adId,
    analysisId: analysis.id,
    status: 'PENDING',
    createdAt: now,
    updatedAt: now,
    imageJobs,
    videoJobs,
    selectedImageUrl: null,
    selectedVideoUrl: null,
    adCopy: imageAdCopy ?? videoAdCopy ?? analysis.adCopies[0],
  };
  await cacheService.set(`ad:meta:${adId}`, ad, AD_TTL);
  await cacheService.set(`ad:pending-campaign:${adId}`, publishData, AD_TTL);

  logger.info('Analysis done — generation jobs queued', { adId, campaignId, includesImage, includesVideo });

  if (!includesImage && !includesVideo) {
    await tryQueuePublish(adId);
  }
}

export function startAnalysisWorker(): Worker<AnalysisJobData> {
  const worker = new Worker<AnalysisJobData>(QUEUE_NAMES.ANALYSIS, processAnalysisJob, {
    connection: redisConnection,
    concurrency: 3,
    lockDuration: 120_000,
    lockRenewTime: 15_000,
  });

  worker.on('completed', (job) => {
    logger.info('Analysis worker job completed', { jobId: job.id, adId: job.data.adId });
  });

  worker.on('failed', async (job, err) => {
    logger.error('Analysis worker job failed', { jobId: job?.id, adId: job?.data.adId, err: err.message });
    if (job?.data.adId) {
      await cacheService.hset(`ad:${job.data.adId}`, 'analysisStatus', 'FAILED');
      await cacheService.hset(`ad:${job.data.adId}`, 'imageStatus', 'FAILED');
      await cacheService.hset(`ad:${job.data.adId}`, 'videoStatus', 'FAILED');
      await tryQueuePublish(job.data.adId).catch(() => undefined);
    }
  });

  logger.info('Analysis worker started');
  return worker;
}
