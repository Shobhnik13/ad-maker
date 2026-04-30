import OpenAI from 'openai';
import { config } from '../../config/index';
import { logger } from '../../config/logger';
import { ExternalServiceError } from '../../errors/ExternalServiceError';

export interface OpenAIImageOptions {
  numImages?: number;
  size?: '1024x1024' | '1536x1024' | '1024x1536';
}

export interface OpenAIImageResult {
  imageUrls: string[];
  seed: number;
}

export class OpenAIImageService {
  private client: OpenAI;

  constructor() {
    this.client = new OpenAI({ apiKey: config.openai.apiKey });
  }

  async generateImage(prompt: string, options: OpenAIImageOptions = {}): Promise<OpenAIImageResult> {
    logger.info('Generating image with gpt-image-2', { promptChars: prompt.length, promptPreview: prompt.slice(0, 120) });

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const raw = await (this.client.images.generate as any)({
        model: config.openai.imageModel,
        prompt,
        n: options.numImages ?? 1,
        size: options.size ?? '1024x1536',
        quality: config.openai.imageQuality,
      });

      const data: Array<{ b64_json?: string; url?: string }> = raw?.data ?? [];
      const imageUrls = data
        .map((img) => {
          if (img.url) return img.url;
          if (img.b64_json) return `data:image/png;base64,${img.b64_json}`;
          return null;
        })
        .filter((url): url is string => !!url);

      if (imageUrls.length === 0) throw new Error('No image in OpenAI response');

      logger.info('gpt-image-2 generation completed', { count: imageUrls.length });
      return { imageUrls, seed: 0 };
    } catch (err) {
      logger.error('gpt-image-2 generation failed', { err: err instanceof Error ? err.message : String(err) });
      throw new ExternalServiceError('OpenAI gpt-image-2', 'Image generation failed', {
        cause: err instanceof Error ? err : new Error(String(err)),
      });
    }
  }
}

export const openaiImageService = new OpenAIImageService();
