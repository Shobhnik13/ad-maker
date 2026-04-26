import OpenAI from 'openai';
import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { config } from '../../config/index';
import { logger } from '../../config/logger';
import { ExternalServiceError } from '../../errors/ExternalServiceError';

const IMAGES_DIR = path.join(process.cwd(), 'public', 'images');
if (!fs.existsSync(IMAGES_DIR)) fs.mkdirSync(IMAGES_DIR, { recursive: true });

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
    logger.info('Generating image with gpt-image-2', { prompt: prompt.slice(0, 80) });

    try {
      // gpt-image-2: no response_format param, returns b64_json, n up to 10
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const raw = await (this.client.images.generate as any)({
        model: config.openai.imageModel,
        prompt,
        n: options.numImages ?? 1,
        size: options.size ?? '1024x1024',
        quality: config.openai.imageQuality, // low | medium | high
      });

      const data: Array<{ b64_json?: string; url?: string }> = raw?.data ?? [];
      const imageUrls = data
        .map((img) => {
          if (img.url) return img.url;
          if (img.b64_json) {
            const filename = `${uuidv4()}.png`;
            const filepath = path.join(IMAGES_DIR, filename);
            fs.writeFileSync(filepath, Buffer.from(img.b64_json, 'base64'));
            return `/images/${filename}`;
          }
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
