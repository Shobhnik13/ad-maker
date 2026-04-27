import fs from 'fs';
import path from 'path';
import { Worker } from 'bullmq';
import { redisConnection, QUEUE_NAMES } from '../queue.config';
import { openaiImageService } from '../../services/openai/openai.image.service';
import { cacheService } from '../../services/cache/cache.service';
import { geminiService } from '../../services/gemini/gemini.service';
import { tryQueuePublish } from '../orchestrator';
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
    const fakeUrls = [
      `https://picsum.photos/seed/${adId}/1024/1024`,
      `https://picsum.photos/seed/${adId}a/1024/1024`,
      `https://picsum.photos/seed/${adId}b/1024/1024`,
    ];
    await cacheService.hset(`ad:${adId}`, 'imageUrls', fakeUrls.join(','));
    await cacheService.hset(`ad:${adId}`, 'selectedImageUrl', fakeUrls[0]!);
    await cacheService.hset(`ad:${adId}`, 'imageStatus', 'COMPLETED');
    logger.info('Mock image completed', { adId, count: fakeUrls.length });
    await tryQueuePublish(adId);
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

  // Save all images to disk (gpt-image-2 returns b64_json by default)
  const dir = path.join(process.cwd(), 'public', 'generated');
  await fs.promises.mkdir(dir, { recursive: true });

  const savedUrls: string[] = [];
  for (let i = 0; i < result.imageUrls.length; i++) {
    let imgUrl = result.imageUrls[i] ?? '';
    if (imgUrl.startsWith('data:image/')) {
      const base64 = imgUrl.split(',')[1] ?? '';
      const buffer = Buffer.from(base64, 'base64');
      const filename = `${adId}-${i}.png`;
      await fs.promises.writeFile(path.join(dir, filename), buffer);
      imgUrl = `/generated/${filename}`;
    }
    savedUrls.push(imgUrl);
  }

  const primaryImageUrl = savedUrls[0] ?? '';

  // Write URLs first, THEN flip status — prevents a poll from seeing COMPLETED with no URLs
  await cacheService.hset(`ad:${adId}`, 'imageUrls', savedUrls.join(','));
  await cacheService.hset(`ad:${adId}`, 'selectedImageUrl', primaryImageUrl);
  await cacheService.hset(`ad:${adId}`, 'imageStatus', 'COMPLETED');
  logger.info('Image generation completed', { adId, count: savedUrls.length });

  await tryQueuePublish(adId);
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

  worker.on('failed', async (job, err) => {
    logger.error('Image worker job failed', { jobId: job?.id, adId: job?.data.adId, err: err.message });
    if (job?.data.adId) {
      await cacheService.hset(`ad:${job.data.adId}`, 'imageStatus', 'FAILED');
      await tryQueuePublish(job.data.adId).catch(() => undefined);
    }
  });

  logger.info('Image worker started');
  return worker;
}
