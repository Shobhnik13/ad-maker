import type { ConnectionOptions, DefaultJobOptions } from 'bullmq';
import { config } from '../config/index';

export const redisConnection: ConnectionOptions = {
  host: config.redis.host,
  port: config.redis.port,
  password: config.redis.password,
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
};

export const defaultJobOptions: DefaultJobOptions = {
  removeOnComplete: { count: 100 },
  removeOnFail: { count: 500 },
};

export const QUEUE_NAMES = {
  ANALYSIS: 'analysis',
  IMAGE_GENERATION: 'image-generation',
  VIDEO_GENERATION: 'video-generation',
  META_PUBLISH: 'meta-publish',
} as const;
