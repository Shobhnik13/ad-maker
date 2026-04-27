import { Worker } from 'bullmq';
import { redisConnection, QUEUE_NAMES } from '../queue.config';
import { falVideoService } from '../../services/fal/fal.video.service';
import { cacheService } from '../../services/cache/cache.service';
import { geminiService } from '../../services/gemini/gemini.service';
import { tryQueuePublish } from '../orchestrator';
import { logger } from '../../config/logger';
import { config } from '../../config/index';
import type { VideoGenerationJobData } from '../../types/jobs';
import type { Job } from 'bullmq';

const VIDEO_POLL_INTERVAL = 15_000;
const VIDEO_MAX_POLLS = 40;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function processVideoJob(job: Job<VideoGenerationJobData>): Promise<void> {
  const { adId, adCopy, sourceImageUrl } = job.data;

  logger.info('Starting video generation job', { adId, mock: config.mockGeneration });
  await cacheService.hset(`ad:${adId}`, 'videoStatus', 'PROCESSING');

  if (!config.mockGeneration) {
    await sleep(3_000);
    const fakeUrl = `https://v3b.fal.media/files/b/0a97d719/nTydaHrqT5C8CscV9lix1_video.mp4`;
    await cacheService.hset(`ad:${adId}`, 'videoUrls', fakeUrl);
    await cacheService.hset(`ad:${adId}`, 'selectedVideoUrl', fakeUrl);
    await cacheService.hset(`ad:${adId}`, 'videoStatus', 'COMPLETED');
    await cacheService.hset(`ad:${adId}`, 'videoDuration', '5');
    logger.info('Mock video completed', { adId });
    await tryQueuePublish(adId);
    return;
  }

  const headline = adCopy.headlines[0] ?? adCopy.format;
  const description = adCopy.descriptions[0] ?? '';
  const duration = job.data.videoOptions.duration ?? 5;
  const brandContext = job.data.brandContext;
  const prompt = brandContext
    ? await geminiService.generateVideoPrompt(brandContext, { headline, description }, duration)
    : `Short commercial advertisement. ${headline}. ${description}. Dynamic camera movement, cinematic color grade, professional lighting. ${duration} seconds.`;

  let falRequestId: string;
  if (sourceImageUrl) {
    falRequestId = await falVideoService.submitImageToVideoJob(sourceImageUrl, prompt, job.data.videoOptions);
  } else {
    falRequestId = await falVideoService.submitTextToVideoJob(prompt, job.data.videoOptions);
  }

  const isI2V = !!sourceImageUrl;

  for (let i = 0; i < VIDEO_MAX_POLLS; i++) {
    await sleep(VIDEO_POLL_INTERVAL);

    const status = await falVideoService.pollJobStatus(falRequestId, isI2V);
    logger.info('Seedance job status', { adId, falRequestId, status, poll: i + 1 });

    if (status === 'IN_QUEUE' || status === 'IN_PROGRESS') continue;

    if (status === 'FAILED') {
      await cacheService.hset(`ad:${adId}`, 'videoStatus', 'FAILED');
      await tryQueuePublish(adId);
      throw new Error(`Seedance job ${falRequestId} failed`);
    }

    const result = await falVideoService.getJobResult(falRequestId, isI2V);
    logger.info('Seedance video generation completed', { adId, videoUrl: result.videoUrl });

    await cacheService.hset(`ad:${adId}`, 'videoUrls', result.videoUrl);
    await cacheService.hset(`ad:${adId}`, 'selectedVideoUrl', result.videoUrl);
    await cacheService.hset(`ad:${adId}`, 'videoStatus', 'COMPLETED');
    if (result.thumbnailUrl) await cacheService.hset(`ad:${adId}`, 'videoThumbnailUrl', result.thumbnailUrl);
    await cacheService.hset(`ad:${adId}`, 'videoDuration', String(result.durationSeconds));

    await tryQueuePublish(adId);
    return;
  }

  await cacheService.hset(`ad:${adId}`, 'videoStatus', 'FAILED');
  await tryQueuePublish(adId);
  throw new Error(`Seedance job ${falRequestId} timed out after ${VIDEO_MAX_POLLS} polls`);
}

export function startVideoWorker(): Worker<VideoGenerationJobData> {
  const worker = new Worker<VideoGenerationJobData>(
    QUEUE_NAMES.VIDEO_GENERATION,
    processVideoJob,
    {
      connection: redisConnection,
      concurrency: 2,
      lockDuration: 900_000,
      lockRenewTime: 15_000,
    }
  );

  worker.on('completed', (job) => {
    logger.info('Video worker job completed', { jobId: job.id, adId: job.data.adId });
  });

  worker.on('failed', async (job, err) => {
    logger.error('Video worker job failed', { jobId: job?.id, adId: job?.data.adId, err: err.message });
    if (job?.data.adId) {
      await cacheService.hset(`ad:${job.data.adId}`, 'videoStatus', 'FAILED');
      await tryQueuePublish(job.data.adId).catch(() => undefined);
    }
  });

  logger.info('Video worker started');
  return worker;
}
