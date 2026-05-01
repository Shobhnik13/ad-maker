import { Worker } from 'bullmq';
// import { v4 as uuidv4 } from 'uuid';
import { redisConnection, QUEUE_NAMES } from '../queue.config';
import { openaiImageService } from '../../services/openai/openai.image.service';
import { launchRepository } from '../../repositories/launch.repository';
import { saveImage } from '../../services/storage/storage.service';
// import { videoQueue } from '../video.queue';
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
  const fallbackPrompt = job.data.finalPrompt
    || `Professional advertising campaign photograph. ${headline}. ${description}. Studio strobe lighting, dramatic background, aspirational talent, magazine-quality.`;

  // Per-slot variant prompts — each image gets its own focused creative brief
  const variantPrompts = job.data.finalPrompts ?? [];

  const screenshots = job.data.sourceWebsiteImageUrls ?? (job.data.sourceWebsiteImageUrl ? [job.data.sourceWebsiteImageUrl] : []);
  const numImages = job.data.imageOptions.numImages ?? 3;

  logger.info('Image generation starting', {
    adId,
    mode: screenshots.length > 0 ? `EDIT x${Math.min(screenshots.length, numImages)} (one per screenshot)` : 'GENERATE (from scratch)',
    screenshots: screenshots.length,
    variantPrompts: variantPrompts.length,
    numImages,
    promptPreview: (variantPrompts[0] ?? fallbackPrompt).slice(0, 150),
  });

  const savedUrls: string[] = [];

  if (screenshots.length > 0) {
    // Pad screenshots cyclically to fill numImages slots — each slot still gets its own variant prompt
    // so even when only 1 screenshot is available, 3 distinct edits are produced
    const targets: string[] = Array.from({ length: numImages }, (_, i) => screenshots[i % screenshots.length]!);
    const editResults = await Promise.allSettled(
      targets.map((screenshotUrl, i) => {
        const prompt = variantPrompts[i] ?? fallbackPrompt;
        logger.info('Editing screenshot', { adId, index: i, slot: i, screenshotUrl: screenshotUrl.slice(0, 80), promptPreview: prompt.slice(0, 80) });
        return openaiImageService.editImage(screenshotUrl, prompt, { numImages: 1 });
      })
    );
    for (let i = 0; i < editResults.length; i++) {
      const r = editResults[i];
      if (r.status === 'fulfilled') {
        const imgUrl = r.value.imageUrls[0] ?? '';
        const base64 = imgUrl.startsWith('data:image/') ? imgUrl.split(',')[1] ?? '' : '';
        const buffer = base64 ? Buffer.from(base64, 'base64') : Buffer.from(imgUrl);
        const savedUrl = await saveImage(buffer, `${adId}-${i}.png`);
        savedUrls.push(savedUrl);
        logger.info('Screenshot edit saved', { adId, index: i, savedUrl });
      } else {
        logger.warn('Screenshot edit failed', { adId, index: i, err: String(r.reason) });
      }
    }
    if (savedUrls.length === 0) {
      logger.warn('All screenshot edits failed', { adId });
    }
  } else {
    const result = await openaiImageService.generateImage(fallbackPrompt, { numImages });
    for (let i = 0; i < result.imageUrls.length; i++) {
      const imgUrl = result.imageUrls[i] ?? '';
      const base64 = imgUrl.startsWith('data:image/') ? imgUrl.split(',')[1] ?? '' : '';
      const buffer = base64 ? Buffer.from(base64, 'base64') : Buffer.from(imgUrl);
      const savedUrl = await saveImage(buffer, `${adId}-${i}.png`);
      savedUrls.push(savedUrl);
    }
  }

  await launchRepository.updateStep(adId, 'image', {
    status: 'COMPLETED',
    urls: savedUrls,
    completedAt: new Date(),
  });
  logger.info('Image generation completed', { adId, count: savedUrls.length });

  // if (job.data.chainVideo && job.data.videoJobData && savedUrls.length > 0) {
  //   const { adCopy: videoAdCopy, finalPrompt: videoPrompt, videoOptions } = job.data.videoJobData;
  //   await videoQueue.add('generate-video', {
  //     adId,
  //     analysisId: job.data.analysisId,
  //     adCopy: videoAdCopy,
  //     brandContext: job.data.brandContext,
  //     finalPrompt: videoPrompt,
  //     sourceImageUrl: savedUrls[0],
  //     videoOptions,
  //   }, { jobId: uuidv4() });
  //   await launchRepository.updateStep(adId, 'video', { status: 'PENDING' });
  //   logger.info('Chaining video job with I2V', { adId, sourceImageUrl: savedUrls[0] });
  // }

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
