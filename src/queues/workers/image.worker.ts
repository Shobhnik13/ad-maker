import { Worker } from 'bullmq';
import { redisConnection, QUEUE_NAMES } from '../queue.config';
import { falImageService } from '../../services/fal/fal.image.service';
import { cacheService } from '../../services/cache/cache.service';
import { logger } from '../../config/logger';
import { imagePromptFromAdCopy } from '../../services/gemini/gemini.prompts';
import type { ImageGenerationJobData } from '../../types/jobs';
import type { Job } from 'bullmq';

const IMAGE_POLL_DELAY = 10_000;

async function processImageJob(job: Job<ImageGenerationJobData>): Promise<void> {
  const { adId, adCopy } = job.data;

  if (!job.data.falRequestId) {
    logger.info('Submitting FLUX image job', { adId });

    await cacheService.hset(`ad:${adId}`, 'imageStatus', 'PROCESSING');

    const headline = adCopy.headlines[0] ?? adCopy.format;
    const description = adCopy.descriptions[0] ?? '';
    const prompt = imagePromptFromAdCopy('Advertisement', headline, description, 'professional');

    const falRequestId = await falImageService.submitImageJob(prompt, job.data.imageOptions);

    await job.updateData({ ...job.data, falRequestId });
    await job.moveToDelayed(Date.now() + IMAGE_POLL_DELAY, job.token);
    return;
  }

  const status = await falImageService.pollJobStatus(job.data.falRequestId);
  logger.info('FLUX job status', { adId, falRequestId: job.data.falRequestId, status });

  if (status === 'IN_QUEUE' || status === 'IN_PROGRESS') {
    await job.moveToDelayed(Date.now() + IMAGE_POLL_DELAY, job.token);
    return;
  }

  if (status === 'FAILED') {
    await cacheService.hset(`ad:${adId}`, 'imageStatus', 'FAILED');
    await cacheService.hset(`ad:${adId}`, 'status', 'FAILED');
    throw new Error(`FLUX job ${job.data.falRequestId} failed`);
  }

  const result = await falImageService.getJobResult(job.data.falRequestId);

  const primaryImageUrl = result.imageUrls[0] ?? '';
  await cacheService.hset(`ad:${adId}`, 'imageStatus', 'COMPLETED');
  await cacheService.hset(`ad:${adId}`, 'imageUrl', primaryImageUrl);
  await cacheService.hset(`ad:${adId}`, 'imageUrls', JSON.stringify(result.imageUrls));
  await cacheService.hset(`ad:${adId}`, 'imageSeed', String(result.seed));
  await cacheService.hset(`ad:${adId}`, 'selectedImageUrl', primaryImageUrl);

  const videoStatus = await cacheService.hget(`ad:${adId}`, 'videoStatus');
  if (videoStatus === 'COMPLETED') {
    await cacheService.hset(`ad:${adId}`, 'status', 'COMPLETED');
  } else {
    await cacheService.hset(`ad:${adId}`, 'status', 'IMAGE_READY');
  }

  logger.info('FLUX image generation completed', { adId, imageUrl: primaryImageUrl });
}

export function startImageWorker(): Worker<ImageGenerationJobData> {
  const worker = new Worker<ImageGenerationJobData>(
    QUEUE_NAMES.IMAGE_GENERATION,
    processImageJob,
    {
      connection: redisConnection,
      concurrency: 5,
    }
  );

  worker.on('completed', (job) => {
    logger.info('Image worker job completed', { jobId: job.id, adId: job.data.adId });
  });

  worker.on('failed', (job, err) => {
    logger.error('Image worker job failed', {
      jobId: job?.id,
      adId: job?.data.adId,
      err: err.message,
    });
  });

  logger.info('Image worker started');
  return worker;
}
