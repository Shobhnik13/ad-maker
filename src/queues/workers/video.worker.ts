import { Worker } from 'bullmq';
import { redisConnection, QUEUE_NAMES } from '../queue.config';
import { falVideoService } from '../../services/fal/fal.video.service';
import { cacheService } from '../../services/cache/cache.service';
import { logger } from '../../config/logger';
import { videoPromptFromAdCopy } from '../../services/gemini/gemini.prompts';
import type { VideoGenerationJobData } from '../../types/jobs';
import type { Job } from 'bullmq';

const VIDEO_POLL_DELAY = 30_000;

async function processVideoJob(job: Job<VideoGenerationJobData>): Promise<void> {
  const { adId, adCopy, sourceImageUrl } = job.data;

  if (!job.data.falRequestId) {
    logger.info('Submitting Seedance video job', { adId, hasSourceImage: !!sourceImageUrl });

    await cacheService.hset(`ad:${adId}`, 'videoStatus', 'PROCESSING');

    const headline = adCopy.headlines[0] ?? adCopy.format;
    const description = adCopy.descriptions[0] ?? '';
    const prompt = videoPromptFromAdCopy('Advertisement', headline, description, 'professional');

    let falRequestId: string;
    if (sourceImageUrl) {
      falRequestId = await falVideoService.submitImageToVideoJob(
        sourceImageUrl,
        prompt,
        job.data.videoOptions
      );
    } else {
      falRequestId = await falVideoService.submitTextToVideoJob(prompt, job.data.videoOptions);
    }

    await job.updateData({ ...job.data, falRequestId });
    await job.moveToDelayed(Date.now() + VIDEO_POLL_DELAY, job.token);
    return;
  }

  const isI2V = !!sourceImageUrl;
  const status = await falVideoService.pollJobStatus(job.data.falRequestId, isI2V);
  logger.info('Seedance job status', { adId, falRequestId: job.data.falRequestId, status });

  if (status === 'IN_QUEUE' || status === 'IN_PROGRESS') {
    await job.moveToDelayed(Date.now() + VIDEO_POLL_DELAY, job.token);
    return;
  }

  if (status === 'FAILED') {
    await cacheService.hset(`ad:${adId}`, 'videoStatus', 'FAILED');
    await cacheService.hset(`ad:${adId}`, 'status', 'FAILED');
    throw new Error(`Seedance job ${job.data.falRequestId} failed`);
  }

  const result = await falVideoService.getJobResult(job.data.falRequestId, isI2V);

  await cacheService.hset(`ad:${adId}`, 'videoStatus', 'COMPLETED');
  await cacheService.hset(`ad:${adId}`, 'videoUrl', result.videoUrl);
  await cacheService.hset(`ad:${adId}`, 'selectedVideoUrl', result.videoUrl);
  if (result.thumbnailUrl) {
    await cacheService.hset(`ad:${adId}`, 'videoThumbnailUrl', result.thumbnailUrl);
  }
  await cacheService.hset(`ad:${adId}`, 'videoDuration', String(result.durationSeconds));

  const imageStatus = await cacheService.hget(`ad:${adId}`, 'imageStatus');
  if (imageStatus === 'COMPLETED') {
    await cacheService.hset(`ad:${adId}`, 'status', 'COMPLETED');
  } else {
    await cacheService.hset(`ad:${adId}`, 'status', 'VIDEO_READY');
  }

  logger.info('Seedance video generation completed', { adId, videoUrl: result.videoUrl });
}

export function startVideoWorker(): Worker<VideoGenerationJobData> {
  const worker = new Worker<VideoGenerationJobData>(
    QUEUE_NAMES.VIDEO_GENERATION,
    processVideoJob,
    {
      connection: redisConnection,
      concurrency: 2,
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
