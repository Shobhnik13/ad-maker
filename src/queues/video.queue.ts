import { Queue } from 'bullmq';
import { redisConnection, defaultJobOptions, QUEUE_NAMES } from './queue.config';
import type { VideoGenerationJobData } from '../types/jobs';

export const videoQueue = new Queue<VideoGenerationJobData>(QUEUE_NAMES.VIDEO_GENERATION, {
  connection: redisConnection,
  defaultJobOptions: {
    ...defaultJobOptions,
    attempts: 3,
    backoff: { type: 'exponential', delay: 15000 },
  },
});
