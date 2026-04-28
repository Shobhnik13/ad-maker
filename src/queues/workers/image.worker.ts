import { Worker } from 'bullmq';
import { v4 as uuidv4 } from 'uuid';
import { redisConnection, QUEUE_NAMES } from '../queue.config';
import { openaiImageService } from '../../services/openai/openai.image.service';
import { launchRepository } from '../../repositories/launch.repository';
import { openaiAnalysisService } from '../../services/openai/openai.analysis.service';
import { saveImage } from '../../services/storage/storage.service';
import { videoQueue } from '../video.queue';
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
  await launchRepository.updateStep(adId, 'image', { status: 'PROCESSING', startedAt: new Date() });

  if (config.mockGeneration) {
    await sleep(2_000);
    const fakeUrls = [
      `https://picsum.photos/seed/${adId}/1024/1024`,
      `https://picsum.photos/seed/${adId}a/1024/1024`,
      `https://picsum.photos/seed/${adId}b/1024/1024`,
    ];
    await launchRepository.updateStep(adId, 'image', {
      status: 'COMPLETED',
      urls: fakeUrls,
      completedAt: new Date(),
    });
    logger.info('Mock image completed', { adId, count: fakeUrls.length });
    await tryQueuePublish(adId);
    return;
  }

  const headline = adCopy.headlines[0] ?? adCopy.format;
  const description = adCopy.descriptions[0] ?? '';
  const brandContext = job.data.brandContext;
  const prompt = job.data.finalPrompt
    ? job.data.finalPrompt
    : brandContext
      ? await openaiAnalysisService.generateImagePrompt(brandContext, { headline, description })
      : `Professional advertisement photograph. ${headline}. ${description}. Commercial product photography, dramatic lighting, high detail, 4K quality.`;

  const result = await openaiImageService.generateImage(prompt, {
    numImages: job.data.imageOptions.numImages ?? 1,
  });

  const savedUrls: string[] = [];
  for (let i = 0; i < result.imageUrls.length; i++) {
    const imgUrl = result.imageUrls[i] ?? '';
    const base64 = imgUrl.startsWith('data:image/') ? imgUrl.split(',')[1] ?? '' : '';
    const buffer = base64 ? Buffer.from(base64, 'base64') : Buffer.from(imgUrl);
    const filename = `${adId}-${i}.png`;
    const savedUrl = await saveImage(buffer, filename);
    savedUrls.push(savedUrl);
  }

  await launchRepository.updateStep(adId, 'image', {
    status: 'COMPLETED',
    urls: savedUrls,
    completedAt: new Date(),
  });
  logger.info('Image generation completed', { adId, count: savedUrls.length });

  if (job.data.chainVideo && job.data.videoJobData && savedUrls.length > 0) {
    const { adCopy: videoAdCopy, finalPrompt: videoPrompt, videoOptions } = job.data.videoJobData;
    await videoQueue.add('generate-video', {
      adId,
      analysisId: job.data.analysisId,
      adCopy: videoAdCopy,
      brandContext: job.data.brandContext,
      finalPrompt: videoPrompt,
      sourceImageUrl: savedUrls[0],
      videoOptions,
    }, { jobId: uuidv4() });
    await launchRepository.updateStep(adId, 'video', { status: 'PENDING' });
    logger.info('Chaining video job with I2V', { adId, sourceImageUrl: savedUrls[0] });
  }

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
    logger.error('Image worker job failed', { jobId: job?.id, adId: job?.data.adId, err: err.message, attempt: job?.attemptsMade });
    const isFinal = job && job.attemptsMade >= (job.opts.attempts ?? 1);
    if (isFinal && job.data.adId) {
      await launchRepository.updateStep(job.data.adId, 'image', { status: 'FAILED', error: err.message });
      await tryQueuePublish(job.data.adId).catch(() => undefined);
    }
  });

  logger.info('Image worker started');
  return worker;
}
