import 'dotenv/config';
import mongoose from 'mongoose';
import { createApp } from './app';
import { getRedis } from './config/redis';
import { logger } from './config/logger';
import { config } from './config/index';
import { startAnalysisWorker } from './queues/workers/analysis.worker';
import { startImageWorker } from './queues/workers/image.worker';
import { startVideoWorker } from './queues/workers/video.worker';
import { startPublishWorker } from './queues/workers/publish.worker';
import type { Server } from 'http';

async function gracefulShutdown(server: Server): Promise<void> {
  logger.info('Shutdown signal received, draining connections...');

  server.close(async () => {
    const { closeRedis } = await import('./config/redis');
    await closeRedis();
    await mongoose.disconnect();
    logger.info('Server closed');
    process.exit(0);
  });

  setTimeout(() => {
    logger.error('Forced shutdown after timeout');
    process.exit(1);
  }, 30_000);
}

async function bootstrap(): Promise<void> {
  const redis = getRedis();
  await redis.connect();
  await redis.ping();
  logger.info('Redis connection verified');

  await mongoose.connect(config.mongoUri);
  logger.info('MongoDB connected');
  logger.info('Gemini key loaded', { key: config.gemini.apiKey.slice(0, 8) + '...' + config.gemini.apiKey.slice(-4) });

  const app = createApp();
  const server = app.listen(config.port, () => {
    logger.info(`Server listening on port ${config.port}`, { env: config.nodeEnv });
  });

  startAnalysisWorker();
  startImageWorker();
  startVideoWorker();
  startPublishWorker();

  process.on('SIGTERM', () => gracefulShutdown(server));
  process.on('SIGINT', () => gracefulShutdown(server));

  process.on('unhandledRejection', (reason) => {
    logger.error('Unhandled rejection', { reason });
  });

  process.on('uncaughtException', (err) => {
    logger.error('Uncaught exception', { err: err.message, stack: err.stack });
    process.exit(1);
  });
}

bootstrap().catch((err) => {
  console.error('Bootstrap failed:', err);
  process.exit(1);
});
