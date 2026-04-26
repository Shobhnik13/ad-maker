import { getRedis } from '../../config/redis';

export class CacheService {
  async get<T>(key: string): Promise<T | null> {
    const redis = getRedis();
    const value = await redis.get(key);
    if (!value) return null;
    return JSON.parse(value) as T;
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    const redis = getRedis();
    await redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
  }

  async del(key: string): Promise<void> {
    const redis = getRedis();
    await redis.del(key);
  }

  async getOrSet<T>(key: string, factory: () => Promise<T>, ttlSeconds: number): Promise<T> {
    const cached = await this.get<T>(key);
    if (cached !== null) return cached;
    const fresh = await factory();
    await this.set(key, fresh, ttlSeconds);
    return fresh;
  }

  async hset(key: string, field: string, value: string): Promise<void> {
    const redis = getRedis();
    await redis.hset(key, field, value);
  }

  async hget(key: string, field: string): Promise<string | null> {
    const redis = getRedis();
    return redis.hget(key, field);
  }

  async hgetall(key: string): Promise<Record<string, string> | null> {
    const redis = getRedis();
    const result = await redis.hgetall(key);
    return Object.keys(result).length === 0 ? null : result;
  }
}

export const cacheService = new CacheService();
