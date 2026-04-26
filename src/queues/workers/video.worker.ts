import { Worker } from 'bullmq';
import { redisConnection, QUEUE_NAMES } from '../queue.config';
import { falVideoService } from '../../services/fal/fal.video.service';
import { cacheService } from '../../services/cache/cache.service';
import { geminiService } from '../../services/gemini/gemini.service';
import { logger } from '../../config/logger';
import { config } from '../../config/index';
import type { VideoGenerationJobData } from '../../types/jobs';
import type { Job } from 'bullmq';

const VIDEO_POLL_INTERVAL = 15_000;
const VIDEO_MAX_POLLS = 40; // 10 min max

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function processVideoJob(job: Job<VideoGenerationJobData>): Promise<void> {
  const { adId, adCopy, sourceImageUrl } = job.data;

  logger.info('Submitting Seedance video job', { adId, hasSourceImage: !!sourceImageUrl, mock: config.mockGeneration });
  await cacheService.hset(`ad:${adId}`, 'videoStatus', 'PROCESSING');

  if (config.mockGeneration) {
    await sleep(3_000);
    const fakeUrl = `https://www.w3schools.com/html/mov_bbb.mp4`;
    await cacheService.hset(`ad:${adId}`, 'videoStatus', 'COMPLETED');
    await cacheService.hset(`ad:${adId}`, 'videoUrl', fakeUrl);
    await cacheService.hset(`ad:${adId}`, 'selectedVideoUrl', fakeUrl);
    await cacheService.hset(`ad:${adId}`, 'videoDuration', '5');
    const imageStatus = await cacheService.hget(`ad:${adId}`, 'imageStatus');
    const done = imageStatus === 'COMPLETED' || imageStatus === 'SKIPPED' || imageStatus === 'FAILED';
    await cacheService.hset(`ad:${adId}`, 'status', done ? 'COMPLETED' : 'VIDEO_READY');
    logger.info('Mock video completed', { adId, fakeUrl });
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
      const imageStatus = await cacheService.hget(`ad:${adId}`, 'imageStatus');
      if (imageStatus === 'COMPLETED') {
        await cacheService.hset(`ad:${adId}`, 'status', 'COMPLETED');
      } else {
        await cacheService.hset(`ad:${adId}`, 'status', 'FAILED');
      }
      throw new Error(`Seedance job ${falRequestId} failed`);
    }

    const result = await falVideoService.getJobResult(falRequestId, isI2V);
    logger.info('Seedance video generation completed', { adId, videoUrl: result.videoUrl });

    await cacheService.hset(`ad:${adId}`, 'videoStatus', 'COMPLETED');
    await cacheService.hset(`ad:${adId}`, 'videoUrl', result.videoUrl);
    await cacheService.hset(`ad:${adId}`, 'selectedVideoUrl', result.videoUrl);
    if (result.thumbnailUrl) {
      await cacheService.hset(`ad:${adId}`, 'videoThumbnailUrl', result.thumbnailUrl);
    }
    await cacheService.hset(`ad:${adId}`, 'videoDuration', String(result.durationSeconds));

    const imageStatus = await cacheService.hget(`ad:${adId}`, 'imageStatus');
    if (imageStatus === 'COMPLETED' || imageStatus === 'SKIPPED' || imageStatus === 'FAILED') {
      await cacheService.hset(`ad:${adId}`, 'status', 'COMPLETED');
    } else {
      await cacheService.hset(`ad:${adId}`, 'status', 'VIDEO_READY');
    }
    return;
  }

  await cacheService.hset(`ad:${adId}`, 'videoStatus', 'FAILED');
  await cacheService.hset(`ad:${adId}`, 'status', 'FAILED');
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

  worker.on('failed', (job, err) => {
    logger.error('Video worker job failed', {
      jobId: job?.id,
      adId: job?.data.adId,
      err: err.message,
    });
  });

  logger.info('Video worker started');
  return worker;
}
