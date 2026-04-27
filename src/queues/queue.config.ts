import type { ConnectionOptions, DefaultJobOptions } from 'bullmq';
import { config } from '../config/index';

function parseRedisUrl(url: string): ConnectionOptions {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: parseInt(u.port || '6379', 10),
    password: u.password || undefined,
    username: u.username || undefined,
    tls: url.startsWith('rediss://') ? {} : undefined,
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  };
}

const redisUrl = process.env['REDIS_URL'];

export const redisConnection: ConnectionOptions = redisUrl
  ? parseRedisUrl(redisUrl)
  : { host: config.redis.host, port: config.redis.port, password: config.redis.password, maxRetriesPerRequest: null, enableReadyCheck: false };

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
