import { v4 as uuidv4 } from 'uuid';
import { imageQueue } from '../../queues/image.queue';
import { videoQueue } from '../../queues/video.queue';
import { cacheService } from '../../services/cache/cache.service';
import { analysisService } from '../analysis/analysis.service';
import { NotFoundError } from '../../errors/NotFoundError';
import { logger } from '../../config/logger';
import type { GenerateAdsInput } from './ads.schema';
import type { GeneratedAd } from '../../types/models';

const AD_TTL = 30 * 24 * 60 * 60;

export class AdsService {
  async generateAds(input: GenerateAdsInput): Promise<GeneratedAd> {
    const analysis = await analysisService.getById(input.analysisId);
    const adId = uuidv4();
    const now = new Date().toISOString();

    const imageAdCopy = analysis.adCopies.find((c) => c.format === 'SINGLE_IMAGE') ?? analysis.adCopies[0];
    const videoAdCopy = analysis.adCopies.find((c) => c.format === 'VIDEO') ?? analysis.adCopies[0];

    if (!imageAdCopy) throw new NotFoundError('AdCopy', 'no ad copies in analysis');

    const imageJobs: GeneratedAd['imageJobs'] = [];
    const videoJobs: GeneratedAd['videoJobs'] = [];

    const includesImage = input.formats.includes('SINGLE_IMAGE') || input.formats.includes('CAROUSEL');
    const includesVideo = input.formats.includes('VIDEO');

    if (includesImage) {
      const jobId = uuidv4();
      await imageQueue.add('generate-image', {
        adId,
        analysisId: input.analysisId,
        adCopy: imageAdCopy,
        imageOptions: {
          width: input.imageOptions.width ?? 1024,
          height: input.imageOptions.height ?? 1024,
          numImages: input.imageOptions.numImages ?? 3,
          guidanceScale: input.imageOptions.guidanceScale ?? 3.5,
        },
      }, { jobId });

      imageJobs.push({
        jobId,
        falRequestId: null,
        status: 'PENDING',
        imageUrl: null,
        thumbnailUrl: null,
        seed: null,
      });
    }

    if (includesVideo) {
      const jobId = uuidv4();
      await videoQueue.add('generate-video', {
        adId,
        analysisId: input.analysisId,
        adCopy: videoAdCopy,
        videoOptions: {
          duration: input.videoOptions.duration ?? 5,
          aspectRatio: input.videoOptions.aspectRatio ?? '16:9',
        },
      }, { jobId });

      videoJobs.push({
        jobId,
        falRequestId: null,
        status: 'PENDING',
        videoUrl: null,
        thumbnailUrl: null,
        durationSeconds: null,
      });
    }

    const ad: GeneratedAd = {
      id: adId,
      analysisId: input.analysisId,
      status: 'PENDING',
      createdAt: now,
      updatedAt: now,
      imageJobs,
      videoJobs,
      selectedImageUrl: null,
      selectedVideoUrl: null,
      adCopy: imageAdCopy,
    };

    await cacheService.set(`ad:meta:${adId}`, ad, AD_TTL);
    await cacheService.hset(`ad:${adId}`, 'status', 'PENDING');
    await cacheService.hset(`ad:${adId}`, 'imageStatus', includesImage ? 'PENDING' : 'SKIPPED');
    await cacheService.hset(`ad:${adId}`, 'videoStatus', includesVideo ? 'PENDING' : 'SKIPPED');
    await cacheService.hset(`ad:${adId}`, 'analysisId', input.analysisId);

    logger.info('Ad generation queued', { adId, imageJobs: imageJobs.length, videoJobs: videoJobs.length });

    return ad;
  }

  async getById(adId: string): Promise<GeneratedAd> {
    const meta = await cacheService.get<GeneratedAd>(`ad:meta:${adId}`);
    if (!meta) throw new NotFoundError('Ad', adId);

    const liveData = await cacheService.hgetall(`ad:${adId}`);
    if (liveData) {
      meta.status = (liveData['status'] as GeneratedAd['status']) ?? meta.status;
      meta.updatedAt = new Date().toISOString();
      if (liveData['selectedImageUrl']) meta.selectedImageUrl = liveData['selectedImageUrl'];
      if (liveData['selectedVideoUrl']) meta.selectedVideoUrl = liveData['selectedVideoUrl'];

      if (meta.imageJobs[0] && liveData['imageStatus']) {
        meta.imageJobs[0].status = liveData['imageStatus'] as GeneratedAd['imageJobs'][0]['status'];
        if (liveData['imageUrl']) meta.imageJobs[0].imageUrl = liveData['imageUrl'];
      }

      if (meta.videoJobs[0] && liveData['videoStatus']) {
        meta.videoJobs[0].status = liveData['videoStatus'] as GeneratedAd['videoJobs'][0]['status'];
        if (liveData['videoUrl']) meta.videoJobs[0].videoUrl = liveData['videoUrl'];
        if (liveData['videoDuration']) {
          meta.videoJobs[0].durationSeconds = parseInt(liveData['videoDuration'], 10);
        }
      }
    }

    return meta;
  }

  async getStatus(adId: string): Promise<{ adId: string; status: string; imageStatus: string; videoStatus: string }> {
    const data = await cacheService.hgetall(`ad:${adId}`);
    if (!data) throw new NotFoundError('Ad', adId);

    return {
      adId,
      status: data['status'] ?? 'UNKNOWN',
      imageStatus: data['imageStatus'] ?? 'UNKNOWN',
      videoStatus: data['videoStatus'] ?? 'UNKNOWN',
    };
  }
}

export const adsService = new AdsService();
