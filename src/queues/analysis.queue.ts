import { Queue } from 'bullmq';
import { redisConnection, QUEUE_NAMES, defaultJobOptions } from './queue.config';
import type { AnalysisJobData } from '../types/jobs';

export const analysisQueue = new Queue<AnalysisJobData>(QUEUE_NAMES.ANALYSIS, {
  connection: redisConnection,
  defaultJobOptions,
});
