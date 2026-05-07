/**
 * Generates ad images using gpt-image-2.
 *
 * Mirrors the existing pipeline's approach:
 *   - When Firecrawl screenshots are available → images.edit (preserves real logo + brand colors)
 *   - When no screenshot → images.generate (pure generation from prompt)
 *
 * Each image call is wrapped in withRetry (3 attempts, 10s initial delay).
 * The onResult callback is invoked after each image completes — used by run.ts
 * to persist results to MongoDB immediately (enables per-ad crash resume).
 */

import OpenAI, { toFile } from 'openai';
import { config } from '../../config/index';
import { withRetry } from '../../utils/retry';
import { logger } from '../../config/logger';
import { saveImage } from '../../services/storage/storage.service';
import type { AdConcept } from './prompt-builder';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface GenerationResult {
  slug: string;
  success: boolean;
  url?: string;      // R2 public URL or local path
  error?: string;
  usedEdit: boolean;
}

export interface GenerateOptions {
  batchSize?: number;
  onResult?: (result: GenerationResult) => Promise<void>;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function downloadBuffer(url: string): Promise<{ buffer: Buffer; contentType: string }> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed: ${res.status} ${url}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  const contentType = res.headers.get('content-type') ?? 'image/png';
  return { buffer, contentType };
}

async function extractBuffer(data: { b64_json?: string; url?: string } | undefined): Promise<Buffer> {
  if (!data) throw new Error('No image data in response');
  if (data.b64_json) return Buffer.from(data.b64_json, 'base64');
  if (data.url) return (await downloadBuffer(data.url)).buffer;
  throw new Error('Response had neither b64_json nor url');
}

// ─── Single ad generation ─────────────────────────────────────────────────────

async function generateOne(
  openai: OpenAI,
  concept: AdConcept,
  screenshotUrls: string[],
): Promise<GenerationResult> {
  const hasScreenshot = screenshotUrls.length > 0;

  try {
    let responseData: { b64_json?: string; url?: string } | undefined;

    if (hasScreenshot) {
      const sourceUrl = screenshotUrls[0] as string;
      const { buffer, contentType } = await withRetry(
        () => downloadBuffer(sourceUrl),
        {
          attempts: 2,
          initialDelayMs: 1000,
          onRetry: (attempt, err) =>
            logger.warn('[GENERATE] Screenshot download retry', { attempt, err: String(err).slice(0, 80) }),
        },
      );
      const ext = contentType.includes('jpeg') ? 'jpg' : 'png';
      const imageFile = await toFile(buffer, `source.${ext}`, { type: contentType });

      type ImageResponse = { data: Array<{ b64_json?: string; url?: string }> };
      const raw = await withRetry<ImageResponse>(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        () => (openai.images.edit as any)({
          model: config.openai.imageModel,
          image: imageFile,
          prompt: concept.imagePrompt,
          n: 1,
          size: '1024x1536',
        }),
        {
          attempts: 3,
          initialDelayMs: 10000,
          onRetry: (attempt, err) =>
            logger.warn('[GENERATE] images.edit retry', { attempt, slug: concept.slug, err: String(err).slice(0, 80) }),
        },
      );
      responseData = raw?.data?.[0];
    } else {
      type ImageResponse = { data: Array<{ b64_json?: string; url?: string }> };
      const raw = await withRetry<ImageResponse>(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        () => (openai.images.generate as any)({
          model: config.openai.imageModel,
          prompt: concept.imagePrompt,
          n: 1,
          size: '1024x1536',
          quality: 'high',
        }),
        {
          attempts: 3,
          initialDelayMs: 10000,
          onRetry: (attempt, err) =>
            logger.warn('[GENERATE] images.generate retry', { attempt, slug: concept.slug, err: String(err).slice(0, 80) }),
        },
      );
      responseData = raw?.data?.[0];
    }

    const buffer = await extractBuffer(responseData);
    const filename = `brand-ads/${concept.slug}.png`;
    const url = await saveImage(buffer, filename);

    return { slug: concept.slug, success: true, url, usedEdit: hasScreenshot };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { slug: concept.slug, success: false, usedEdit: hasScreenshot, error: message };
  }
}

// ─── Batch runner ─────────────────────────────────────────────────────────────

export async function generateAds(
  concepts: AdConcept[],
  screenshotUrls: string[],
  options: GenerateOptions = {},
): Promise<GenerationResult[]> {
  const { batchSize = 3, onResult } = options;
  const openai = new OpenAI({ apiKey: config.openai.apiKey });
  const results: GenerationResult[] = [];
  const mode = screenshotUrls.length > 0 ? 'images.edit (screenshot source)' : 'images.generate';

  logger.info('[GENERATE] Starting', { count: concepts.length, mode, batchSize });

  for (let i = 0; i < concepts.length; i += batchSize) {
    const batch = concepts.slice(i, i + batchSize);

    const batchResults = await Promise.all(
      batch.map(async (concept, j) => {
        const index = i + j + 1;
        logger.info('[GENERATE] Generating', { index, total: concepts.length, slug: concept.slug });
        const result = await generateOne(openai, concept, screenshotUrls);

        if (result.success) {
          logger.info('[GENERATE] Done', { index, total: concepts.length, slug: result.slug, url: result.url });
        } else {
          logger.error('[GENERATE] Failed', { index, total: concepts.length, slug: result.slug, error: result.error });
        }

        if (onResult) await onResult(result);

        return result;
      }),
    );

    results.push(...batchResults);

    if (i + batchSize < concepts.length) {
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  return results;
}
