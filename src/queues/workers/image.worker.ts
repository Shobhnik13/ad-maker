import { Worker } from 'bullmq';
import { redisConnection, QUEUE_NAMES } from '../queue.config';
import { openaiImageService } from '../../services/openai/openai.image.service';
import { cacheService } from '../../services/cache/cache.service';
import { geminiService } from '../../services/gemini/gemini.service';
import { logger } from '../../config/logger';
import { config } from '../../config/index';
import type { ImageGenerationJobData } from '../../types/jobs';
import type { Job } from 'bullmq';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function processImageJob(job: Job<ImageGenerationJobData>): Promise<void> {
  const { adId, adCopy } = job.data;

  logger.info('Starting image generation job', { adId, mock: config.mockGeneration });
  await cacheService.hset(`ad:${adId}`, 'imageStatus', 'PROCESSING');

  if (config.mockGeneration) {
    await sleep(2_000);
    const fakeUrl = `https://picsum.photos/seed/${adId}/1024/1024`;
    await cacheService.hset(`ad:${adId}`, 'imageStatus', 'COMPLETED');
    await cacheService.hset(`ad:${adId}`, 'imageUrl', fakeUrl);
    await cacheService.hset(`ad:${adId}`, 'imageUrls', JSON.stringify([fakeUrl]));
    await cacheService.hset(`ad:${adId}`, 'imageSeed', '0');
    await cacheService.hset(`ad:${adId}`, 'selectedImageUrl', fakeUrl);
    const videoStatus = await cacheService.hget(`ad:${adId}`, 'videoStatus');
    const done = videoStatus === 'COMPLETED' || videoStatus === 'SKIPPED' || videoStatus === 'FAILED';
    await cacheService.hset(`ad:${adId}`, 'status', done ? 'COMPLETED' : 'IMAGE_READY');
    logger.info('Mock image completed', { adId, fakeUrl });
    return;
  }

  const headline = adCopy.headlines[0] ?? adCopy.format;
  const description = adCopy.descriptions[0] ?? '';
  const brandContext = job.data.brandContext;
  const prompt = brandContext
    ? await geminiService.generateImagePrompt(brandContext, { headline, description })
    : `Professional advertisement photograph. ${headline}. ${description}. Commercial product photography, dramatic lighting, high detail, 4K quality.`;

  const result = await openaiImageService.generateImage(prompt, {
    numImages: job.data.imageOptions.numImages ?? 1,
  });

  const primaryImageUrl = result.imageUrls[0] ?? '';
  logger.info('Image generation completed', { adId, imageUrl: primaryImageUrl, totalImages: result.imageUrls.length });

  await cacheService.hset(`ad:${adId}`, 'imageStatus', 'COMPLETED');
  await cacheService.hset(`ad:${adId}`, 'imageUrl', primaryImageUrl);
  await cacheService.hset(`ad:${adId}`, 'imageUrls', JSON.stringify(result.imageUrls));
  await cacheService.hset(`ad:${adId}`, 'imageSeed', String(result.seed));
  await cacheService.hset(`ad:${adId}`, 'selectedImageUrl', primaryImageUrl);

  const videoStatus = await cacheService.hget(`ad:${adId}`, 'videoStatus');
  if (videoStatus === 'COMPLETED' || videoStatus === 'SKIPPED' || videoStatus === 'FAILED') {
    await cacheService.hset(`ad:${adId}`, 'status', 'COMPLETED');
  } else {
    await cacheService.hset(`ad:${adId}`, 'status', 'IMAGE_READY');
  }
}

export function startImageWorker(): Worker<ImageGenerationJobData> {
  const worker = new Worker<ImageGenerationJobData>(
    QUEUE_NAMES.IMAGE_GENERATION,
    processImageJob,
    {
      connection: redisConnection,
      concurrency: 5,
      lockDuration: 300_000,
      lockRenewTime: 10_000,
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
