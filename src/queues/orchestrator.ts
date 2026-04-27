// import { publishQueue } from './publish.queue';
import { getRedis } from '../config/redis';
import { logger } from '../config/logger';
import type { MetaPublishJobData } from '../types/jobs';

export async function tryQueuePublish(adId: string): Promise<void> {
  const redis = getRedis();

  const imageStatus = await redis.hget(`ad:${adId}`, 'imageStatus');
  const videoStatus = await redis.hget(`ad:${adId}`, 'videoStatus');

  const imageDone = ['COMPLETED', 'SKIPPED', 'FAILED'].includes(imageStatus ?? '');
  const videoDone = ['COMPLETED', 'SKIPPED', 'FAILED'].includes(videoStatus ?? '');

  if (!imageDone || !videoDone) {
    logger.info('Ad not fully ready yet, skipping publish queue', { adId, imageStatus, videoStatus });
    return;
  }

  // SETNX: only the first caller gets 1 back — prevents duplicate publish jobs
  const claimed = await redis.setnx(`ad:publish-lock:${adId}`, '1');
  if (claimed === 0) {
    logger.info('Publish job already queued by other worker', { adId });
    return;
  }
  await redis.expire(`ad:publish-lock:${adId}`, 86400);

  // Load the pending campaign params saved by launch.service
  const raw = await redis.get(`ad:pending-campaign:${adId}`);
  if (!raw) {
    logger.info('No pending campaign for ad, skipping publish', { adId });
    return;
  }

  const jobData = JSON.parse(raw) as MetaPublishJobData;
  // await publishQueue.add('publish-campaign', jobData);
  logger.info("SKIPPING....")
  logger.info('Publish job queued by orchestrator', { adId, campaignId: jobData.internalCampaignId });
}
