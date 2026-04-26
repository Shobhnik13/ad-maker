import { Queue } from 'bullmq';
import { redisConnection, defaultJobOptions, QUEUE_NAMES } from './queue.config';
import type { MetaPublishJobData } from '../types/jobs';

export const publishQueue = new Queue<MetaPublishJobData>(QUEUE_NAMES.META_PUBLISH, {
  connection: redisConnection,
  defaultJobOptions: {
    ...defaultJobOptions,
    attempts: 5,
    backoff: { type: 'exponential', delay: 10000 },
  },
});
