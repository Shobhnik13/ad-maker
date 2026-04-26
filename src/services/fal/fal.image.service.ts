import { fal } from '@fal-ai/client';
import { config } from '../../config/index';
import { logger } from '../../config/logger';
import { ExternalServiceError } from '../../errors/ExternalServiceError';

export interface ImageGenOptions {
  width?: number;
  height?: number;
  numImages?: number;
  guidanceScale?: number;
}

export interface FalImageResult {
  requestId: string;
  imageUrls: string[];
  seed: number;
}

export type FalJobStatus = 'IN_QUEUE' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';

interface FalStatusResponse {
  status: string;
}

interface FalImageResponse {
  data?: { images?: Array<{ url: string }>; seed?: number };
  images?: Array<{ url: string }>;
  seed?: number;
}

export class FalImageService {
  constructor() {
    fal.config({ credentials: config.fal.key });
  }

  async submitImageJob(prompt: string, options: ImageGenOptions = {}): Promise<string> {
    logger.info('Submitting FLUX image generation job', { prompt: prompt.slice(0, 80) });

    try {
      const model = config.fal.fluxModel;
      const isPro = model.includes('pro');
      const isSchnell = model.includes('schnell');

      // Pro models only accept prompt, image_size, num_images — no steps or guidance
      // Schnell uses 4 steps max, no guidance_scale
      // Dev uses full params
      const extraParams = isPro
        ? {}
        : isSchnell
          ? { num_inference_steps: 4 }
          : { guidance_scale: options.guidanceScale ?? 3.5, num_inference_steps: 28 };

      const handle = await fal.queue.submit(model, {
        input: {
          prompt,
          image_size: {
            width: options.width ?? 1024,
            height: options.height ?? 1024,
          },
          num_images: options.numImages ?? config.fal.imageCount,
          enable_safety_checker: true,
          ...extraParams,
        },
      });

      logger.info('FLUX job submitted', { requestId: handle.request_id });
      return handle.request_id;
    } catch (err) {
      logger.error('FLUX job submission failed', { err });
      throw new ExternalServiceError('fal.ai FLUX', 'Image job submission failed', {
        cause: err instanceof Error ? err : undefined,
      });
    }
  }

  async pollJobStatus(requestId: string): Promise<FalJobStatus> {
    try {
      const status = await fal.queue.status(config.fal.fluxModel, {
        requestId,
        logs: false,
      }) as FalStatusResponse;

      const s = status.status?.toUpperCase();
      if (s === 'COMPLETED') return 'COMPLETED';
      if (s === 'FAILED') return 'FAILED';
      if (s === 'IN_PROGRESS') return 'IN_PROGRESS';
      return 'IN_QUEUE';
    } catch (err) {
      logger.error('FLUX status poll failed', { requestId, err });
      throw new ExternalServiceError('fal.ai FLUX', 'Status poll failed', {
        cause: err instanceof Error ? err : undefined,
      });
    }
  }

  async getJobResult(requestId: string): Promise<FalImageResult> {
    try {
      const result = await fal.queue.result(config.fal.fluxModel, {
        requestId,
      }) as FalImageResponse;

      const images = result.data?.images ?? result.images ?? [];
      const seed = result.data?.seed ?? result.seed ?? 0;
      return {
        requestId,
        imageUrls: images.map((img) => img.url),
        seed,
      };
    } catch (err) {
      logger.error('FLUX result fetch failed', { requestId, err });
      throw new ExternalServiceError('fal.ai FLUX', 'Result fetch failed', {
        cause: err instanceof Error ? err : undefined,
      });
    }
  }
}

export const falImageService = new FalImageService();
