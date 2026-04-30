import OpenAI from 'openai';
import { logger } from '../../../config/logger';
import { IMAGE_PROMPT_SYSTEM, VIDEO_PROMPT_SYSTEM, ENHANCE_SYSTEM } from './prompts';
import type { AdScript } from '../../../types/models';

export interface VideoAndScript {
  seedancePrompt: string;
  motionBlock: string;
  scriptBlock: AdScript;
  hookVariants: string[];
  deliveryNotes: string;
  subjectMotion: string;
}

function fallbackVideoAndScript(): VideoAndScript {
  return {
    seedancePrompt: '',
    motionBlock: '',
    scriptBlock: { hook: '', problem: '', reveal: '', proof: '', cta: '', fullScript: '', hookVariants: [], deliveryNotes: undefined },
    hookVariants: [],
    deliveryNotes: '',
    subjectMotion: '',
  };
}

export async function generateImagePrompt(client: OpenAI, model: string, contextStr: string): Promise<string> {
  const response = await client.chat.completions.create({
    model,
    messages: [
      { role: 'system', content: IMAGE_PROMPT_SYSTEM },
      { role: 'user', content: `Brand research:\n${contextStr}\n\nWrite the imagePrompt now. Must be 400-600 words. Professional ad photoshoot style. Spell the brand name EXACTLY as in the research.` },
    ],
    temperature: 0.4,
    max_tokens: 2_000,
  });
  const text = response.choices[0]?.message?.content?.trim() ?? '';
  logger.info('[GENERATOR] imagePrompt done', { words: text.split(' ').length });
  return text;
}

export async function generateVideoAndScript(client: OpenAI, model: string, contextStr: string): Promise<VideoAndScript> {
  const response = await client.chat.completions.create({
    model,
    messages: [
      { role: 'system', content: VIDEO_PROMPT_SYSTEM },
      { role: 'user', content: `Brand context:\n${contextStr}\n\nGenerate the Seedance prompt + script JSON now. Use REAL language from rawResearchNotes. Product name spelled exactly as in brand.name.` },
    ],
    temperature: 0.4,
    max_tokens: 3_000,
  });

  const text = response.choices[0]?.message?.content ?? '';
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) {
    logger.warn('[GENERATOR] video+script JSON not found, using fallback');
    return fallbackVideoAndScript();
  }
  try {
    type RawOut = {
      seedancePrompt?: string;
      motionBlock?: string;
      scriptBlock?: { hook?: string; problem?: string; reveal?: string; proof?: string; cta?: string; fullScript?: string };
      hookVariants?: string[];
      deliveryNotes?: string;
      subjectMotion?: string;
    };
    const r = JSON.parse(match[0]) as RawOut;
    const sb = r.scriptBlock ?? {};
    logger.info('[GENERATOR] video+script done', {
      seedancePromptChars: r.seedancePrompt?.length ?? 0,
      hook: sb.hook?.slice(0, 60),
      variants: r.hookVariants?.length ?? 0,
    });
    return {
      seedancePrompt: r.seedancePrompt ?? '',
      motionBlock: r.motionBlock ?? '',
      scriptBlock: {
        hook: sb.hook ?? '',
        problem: sb.problem ?? '',
        reveal: sb.reveal ?? '',
        proof: sb.proof ?? '',
        cta: sb.cta ?? '',
        fullScript: sb.fullScript ?? [sb.hook, sb.problem, sb.reveal, sb.proof, sb.cta].filter(Boolean).join(' '),
        hookVariants: r.hookVariants ?? [],
        deliveryNotes: r.deliveryNotes ?? undefined,
      },
      hookVariants: r.hookVariants ?? [],
      deliveryNotes: r.deliveryNotes ?? '',
      subjectMotion: r.subjectMotion ?? '',
    };
  } catch {
    logger.warn('[GENERATOR] video+script JSON parse failed, using fallback');
    return fallbackVideoAndScript();
  }
}

export async function enhancePrompts(
  client: OpenAI,
  model: string,
  imagePrompt: string,
  videoPrompt: string,
  brandContext?: string,
): Promise<{ imagePrompt: string; videoPrompt: string }> {
  const userMsg = [
    brandContext ? `Brand context: ${brandContext}` : '',
    `IMAGE PROMPT (enhance this):\n${imagePrompt}`,
    `VIDEO PROMPT (enhance this):\n${videoPrompt}`,
  ].filter(Boolean).join('\n\n');

  logger.info('[ENHANCE] Enhancing user-reviewed prompts', { imageChars: imagePrompt.length, videoChars: videoPrompt.length });

  const response = await client.chat.completions.create({
    model,
    messages: [
      { role: 'system', content: ENHANCE_SYSTEM },
      { role: 'user', content: userMsg },
    ],
    temperature: 0.3,
    max_tokens: 8_000,
  });

  const text = response.choices[0]?.message?.content ?? '';
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) {
    logger.warn('[ENHANCE] No JSON in response, using originals');
    return { imagePrompt, videoPrompt };
  }
  try {
    const parsed = JSON.parse(match[0]) as { imagePrompt?: string; videoPrompt?: string };
    return {
      imagePrompt: parsed.imagePrompt?.trim() || imagePrompt,
      videoPrompt: parsed.videoPrompt?.trim() || videoPrompt,
    };
  } catch {
    logger.warn('[ENHANCE] JSON parse failed, using originals');
    return { imagePrompt, videoPrompt };
  }
}
