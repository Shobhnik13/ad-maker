import { Queue } from 'bullmq';
import { redisConnection, defaultJobOptions, QUEUE_NAMES } from './queue.config';
import type { ImageGenerationJobData } from '../types/jobs';

export const imageQueue = new Queue<ImageGenerationJobData>(QUEUE_NAMES.IMAGE_GENERATION, {
  connection: redisConnection,
  defaultJobOptions: {
    ...defaultJobOptions,
    attempts: 3,
    backoff: { type: 'exponential', delay: 5000 },
  },
});
