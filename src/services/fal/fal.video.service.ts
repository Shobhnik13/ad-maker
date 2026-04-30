import { fal } from '@fal-ai/client';
import { config } from '../../config/index';
import { logger } from '../../config/logger';
import { ExternalServiceError } from '../../errors/ExternalServiceError';
import type { FalJobStatus } from './fal.image.service';

export interface VideoGenOptions {
  duration?: 5 | 10 | 15;
  aspectRatio?: '16:9' | '9:16' | '1:1';
  resolution?: '480p' | '720p';
}

export interface FalVideoResult {
  requestId: string;
  videoUrl: string;
  thumbnailUrl: string | null;
  durationSeconds: number;
}

interface FalStatusResponse {
  status: string;
}

interface FalVideoResponse {
  data?: { video?: { url: string }; images?: Array<{ url: string }>; duration?: number };
  video?: { url: string };
  images?: Array<{ url: string }>;
  duration?: number;
}

export class FalVideoService {
  constructor() {
    fal.config({ credentials: config.fal.key });
  }

  async submitTextToVideoJob(prompt: string, options: VideoGenOptions = {}): Promise<string> {
    logger.info('Submitting Seedance T2V job', { promptChars: prompt.length, promptPreview: prompt.slice(0, 120), duration: options.duration ?? 15, aspectRatio: options.aspectRatio ?? '9:16' });

    try {
      const handle = await fal.queue.submit(config.fal.seedanceTextModel, {
        input: {
          prompt,
          duration: options.duration ?? 15,
          aspect_ratio: options.aspectRatio ?? '9:16',
          resolution: options.resolution ?? '720p',
        },
      });

      logger.info('Seedance T2V job submitted', { requestId: handle.request_id });
      return handle.request_id;
    } catch (err) {
      logger.error('Seedance T2V submission failed', { err });
      throw new ExternalServiceError('fal.ai Seedance', 'Text-to-video submission failed', {
        cause: err instanceof Error ? err : undefined,
      });
    }
  }

  async submitImageToVideoJob(
    imageUrl: string,
    prompt: string,
    options: VideoGenOptions = {}
  ): Promise<string> {
    logger.info('Submitting Seedance I2V job', { imageUrl, promptChars: prompt.length, promptPreview: prompt.slice(0, 120), duration: options.duration ?? 15, aspectRatio: options.aspectRatio ?? '9:16' });

    try {
      const handle = await fal.queue.submit(config.fal.seedanceImageModel, {
        input: {
          image_url: imageUrl,
          prompt,
          duration: options.duration ?? 15,
          aspect_ratio: options.aspectRatio ?? '9:16',
          resolution: options.resolution ?? '720p',
        },
      });

      logger.info('Seedance I2V job submitted', { requestId: handle.request_id });
      return handle.request_id;
    } catch (err) {
      logger.error('Seedance I2V submission failed', { err });
      throw new ExternalServiceError('fal.ai Seedance', 'Image-to-video submission failed', {
        cause: err instanceof Error ? err : undefined,
      });
    }
  }

  async pollJobStatus(requestId: string, isImageToVideo: boolean): Promise<FalJobStatus> {
    const model = isImageToVideo ? config.fal.seedanceImageModel : config.fal.seedanceTextModel;
    try {
      const status = await fal.queue.status(model, {
        requestId,
        logs: false,
      }) as FalStatusResponse;

      const s = status.status?.toUpperCase();
      if (s === 'COMPLETED') return 'COMPLETED';
      if (s === 'FAILED') return 'FAILED';
      if (s === 'IN_PROGRESS') return 'IN_PROGRESS';
      return 'IN_QUEUE';
    } catch (err) {
      logger.error('Seedance status poll failed', { requestId, err });
      throw new ExternalServiceError('fal.ai Seedance', 'Status poll failed', {
        cause: err instanceof Error ? err : undefined,
      });
    }
  }

  async getJobResult(requestId: string, isImageToVideo: boolean): Promise<FalVideoResult> {
    const model = isImageToVideo ? config.fal.seedanceImageModel : config.fal.seedanceTextModel;
    try {
      const result = await fal.queue.result(model, { requestId }) as FalVideoResponse;

      const videoUrl = result.data?.video?.url ?? result.video?.url;
      if (!videoUrl) throw new Error('No video URL in result');

      const thumbnailUrl = result.data?.images?.[0]?.url ?? result.images?.[0]?.url ?? null;

      return {
        requestId,
        videoUrl,
        thumbnailUrl,
        durationSeconds: result.data?.duration ?? result.duration ?? 5,
      };
    } catch (err) {
      logger.error('Seedance result fetch failed', { requestId, err });
      throw new ExternalServiceError('fal.ai Seedance', 'Result fetch failed', {
        cause: err instanceof Error ? err : undefined,
      });
    }
  }
}

export const falVideoService = new FalVideoService();
