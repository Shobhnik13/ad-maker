import Redis from 'ioredis';
import { config } from './index';
import { logger } from './logger';

let redisInstance: Redis | null = null;

export function getRedis(): Redis {
  if (!redisInstance) {
    const redisUrl = process.env['REDIS_URL'];
    redisInstance = redisUrl
      ? new Redis(redisUrl, { maxRetriesPerRequest: null, enableReadyCheck: false, lazyConnect: true })
      : new Redis({
          host: config.redis.host,
          port: config.redis.port,
          password: config.redis.password,
          maxRetriesPerRequest: null,
          enableReadyCheck: false,
          lazyConnect: true,
        });

    redisInstance.on('error', (err) => {
      logger.error('Redis connection error', { err: err.message });
    });

    redisInstance.on('connect', () => {
      logger.info('Redis connected');
    });
  }
  return redisInstance;
}

export async function closeRedis(): Promise<void> {
  if (redisInstance) {
    await redisInstance.quit();
    redisInstance = null;
  }
}
