import OpenAI, { toFile } from 'openai';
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

  async editImage(sourceImageUrl: string, prompt: string, options: OpenAIImageOptions = {}): Promise<OpenAIImageResult> {
    logger.info('Editing image with gpt-image-2', { sourceImageUrl, promptChars: prompt.length, promptPreview: prompt.slice(0, 120) });
    try {
      const res = await fetch(sourceImageUrl);
      if (!res.ok) throw new Error(`Failed to fetch source image: ${res.status}`);
      const buffer = Buffer.from(await res.arrayBuffer());
      const contentType = res.headers.get('content-type') ?? 'image/png';
      const ext = contentType.includes('jpeg') ? 'jpg' : 'png';
      const imageFile = await toFile(buffer, `source.${ext}`, { type: contentType });

      logger.info('Source image downloaded', { bytes: buffer.length, contentType });

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const raw = await (this.client.images.edit as any)({
        model: config.openai.imageModel,
        image: imageFile,
        prompt,
        n: options.numImages ?? 1,
        size: options.size ?? '1024x1536',
      });

      const data: Array<{ b64_json?: string; url?: string }> = raw?.data ?? [];
      const imageUrls = data
        .map((img) => {
          if (img.url) return img.url;
          if (img.b64_json) return `data:image/png;base64,${img.b64_json}`;
          return null;
        })
        .filter((url): url is string => !!url);

      if (imageUrls.length === 0) throw new Error('No image in gpt-image-2 edit response');

      logger.info('gpt-image-2 edit completed', { count: imageUrls.length });
      return { imageUrls, seed: 0 };
    } catch (err) {
      logger.error('gpt-image-2 edit failed', { err: err instanceof Error ? err.message : String(err) });
      throw new ExternalServiceError('OpenAI gpt-image-2', 'Image edit failed', {
        cause: err instanceof Error ? err : new Error(String(err)),
      });
    }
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
