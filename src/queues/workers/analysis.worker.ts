import { Worker } from 'bullmq';
import { v4 as uuidv4 } from 'uuid';
import { redisConnection, QUEUE_NAMES } from '../queue.config';
import { analysisService } from '../../modules/analysis/analysis.service';
import { imageQueue } from '../image.queue';
// import { videoQueue } from '../video.queue';
import { launchRepository } from '../../repositories/launch.repository';
import { tryQueuePublish } from '../orchestrator';
import { logger } from '../../config/logger';
import type { AnalysisJobData, BrandContext } from '../../types/jobs';
import type { WebsiteAnalysis } from '../../types/models';
import type { Job } from 'bullmq';

function computeNumImages(
  analysis: WebsiteAnalysis,
  productType: 'physical_dtc' | 'digital_tech',
  requestedMax: number,
): number {
  const usps = analysis.usps ?? [];
  const features = analysis.products[0]?.keyFeatures ?? [];
  const totalDistinctContent = usps.length + features.length;

  let canSupport: number;

  if (productType === 'digital_tech') {
    // Slot 1 needs a 2nd distinct feature, slot 2 needs a 3rd
    if (totalDistinctContent >= 3) canSupport = 3;
    else if (totalDistinctContent >= 2) canSupport = 2;
    else canSupport = 1;
  } else {
    // Slot 1 needs 3 checkmark benefits from usps/features
    const hasEnoughForSlot1 = totalDistinctContent >= 3;
    // Slot 2 needs a real rating number + a real testimonial quote — not just GPT-synthesized
    const spHighlight = analysis._extended?.socialProofHighlight ?? '';
    const hasRealRating = /\d+\.?\d*\s*\/\s*\d|\d\.\d/.test(spHighlight); // e.g. "4.7/5" or "4.7"
    const hasRealTestimonial = !!(analysis._extended?.competitiveIntel?.userComplaints?.length);

    if (hasEnoughForSlot1 && hasRealRating && hasRealTestimonial) canSupport = 3;
    else if (hasEnoughForSlot1) canSupport = 2;
    else canSupport = 1;
  }

  return Math.min(requestedMax, canSupport);
}

function buildBrandContext(analysis: WebsiteAnalysis): BrandContext {
  const primaryProduct = analysis.products[0];
  const vi = analysis.visualIntelligence;
  const ext = analysis._extended;

  const emotionalHooks = [
    ...(ext?.emotionalHooks?.fearTriggers ?? []),
    ...(ext?.emotionalHooks?.aspirationTriggers ?? []),
    ...(ext?.emotionalHooks?.identityStatements ?? []),
    ...(ext?.emotionalHooks?.outcomeStatements ?? []),
  ].slice(0, 6);

  const offerHighlight =
    ext?.offerMechanics?.guaranteeDetails ??
    ext?.offerMechanics?.discountDetails ??
    (ext?.offerMechanics?.hasFreeShipping ? ext.offerMechanics.freeShippingThreshold ?? 'Free shipping' : null) ??
    null;

  return {
    name: analysis.brand.name,
    tagline: analysis.brand.tagline,
    tone: analysis.brand.tone,
    primaryColor: analysis.brand.primaryColor,
    usps: analysis.usps,
    keywords: analysis.keywords,
    primaryProduct: primaryProduct
      ? `${primaryProduct.name}: ${primaryProduct.description}`
      : null,
    audience: [
      analysis.audience.ageRange ?? null,
      ...analysis.audience.interests.slice(0, 3),
      ...analysis.audience.demographics.slice(0, 2),
    ]
      .filter((v) => v !== null && v !== 'null' && v !== '')
      .join(', '),
    productAppearance: vi?.productAppearance ?? ext?.productVisualAppearance ?? null,
    idealScene: vi?.idealScene ?? null,
    customerProfile: vi?.customerProfile ?? null,
    emotionalMood: vi?.emotionalMood ?? null,
    settingKeywords: vi?.settingKeywords ?? [],
    brandVoice: ext?.brandVoice ?? null,
    socialProofHighlight: ext?.socialProofHighlight ?? null,
    audienceLifestyle: ext?.audienceLifestyle ?? null,
    painPoints: analysis.audience.painPoints.slice(0, 4),
    aspirations: ext?.audienceAspirations?.slice(0, 3) ?? [],
    emotionalHooks,
    offerHighlight,
    competitorInsights: analysis.agentPrompts?.competitors?.join(', ') ?? null,
    ugcPotential: ext?.ugcPotential ?? null,
  };
}

async function processAnalysisJob(job: Job<AnalysisJobData>): Promise<void> {
  const { adId, url, formats, imageOptions } = job.data;

  logger.info('[ANALYSIS] Job started', { adId, url, formats });
  await launchRepository.updateStep(adId, 'analysis', { status: 'PROCESSING', startedAt: new Date() });

  // ── Step 1: GPT agent runs full research + generates all prompts ──────────
  const analysis = await analysisService.create(url);

  const ap = analysis.agentPrompts;
  const competitors = ap?.competitors ?? [];
  const imagePrompt = ap?.imagePrompt ?? '';
  const editPrompt = ap?.editPrompt ?? null;
  const editPrompts = ap?.editPrompts ?? [];
  const videoPrompt = ap?.videoPrompt ?? '';
  const adScript = ap?.adScript;
  const sourceWebsiteImageUrl = ap?.sourceImageUrl ?? undefined;
  const allScreenshots = ap?.allScreenshots ?? [];
  // Use variant prompts when available, fall back to single editPrompt, then imagePrompt
  const finalImagePrompt = sourceWebsiteImageUrl && editPrompt ? editPrompt : imagePrompt;

  logger.info('[ANALYSIS] Agent result', {
    adId,
    brand: analysis.brand.name,
    competitors,
    imagePromptChars: imagePrompt.length,
    videoPromptChars: videoPrompt.length,
    scriptHook: adScript?.hook?.slice(0, 80),
    sourceWebsiteImageUrl: sourceWebsiteImageUrl ? sourceWebsiteImageUrl.slice(0, 80) : 'none — will generate from scratch',
    variantPromptsCount: editPrompts.length,
  });

  // ── Step 2: Build brand context from analysis ─────────────────────────────
  const brandContext = buildBrandContext(analysis);

  logger.info('[ANALYSIS] BrandContext built', {
    adId,
    name: brandContext.name,
    tone: brandContext.tone,
    painPoints: brandContext.painPoints,
    ugcPotential: brandContext.ugcPotential,
  });

  // ── Step 2b: Dynamic image count — only generate what the context can fill ─
  // TECH_FLYER_SYSTEM hardcodes that every digital_tech imagePrompt starts with this phrase
  const detectedProductType: 'physical_dtc' | 'digital_tech' =
    (analysis.agentPrompts?.imagePrompt ?? '').startsWith('Use the exact brand logo')
      ? 'digital_tech'
      : 'physical_dtc';

  const dynamicNumImages = computeNumImages(analysis, detectedProductType, imageOptions.numImages);
  logger.info('[ANALYSIS] Dynamic image count computed', {
    adId,
    requested: imageOptions.numImages,
    canSupport: dynamicNumImages,
    productType: detectedProductType,
    totalContent: (analysis.usps?.length ?? 0) + (analysis.products[0]?.keyFeatures?.length ?? 0),
    hasSocialProof: !!(analysis._extended?.socialProofHighlight),
  });

  // ── Step 3: Pick ad copies ────────────────────────────────────────────────
  const imageAdCopy = analysis.adCopies.find((c) => c.format === 'SINGLE_IMAGE') ?? analysis.adCopies[0];
  const videoAdCopy = analysis.adCopies.find((c) => c.format === 'VIDEO') ?? analysis.adCopies[0];
  const includesImage = formats.includes('SINGLE_IMAGE');
  const includesVideo = formats.includes('VIDEO');

  const adCopyData = {
    headlines: imageAdCopy?.headlines ?? [],
    descriptions: imageAdCopy?.descriptions ?? [],
    ctas: imageAdCopy?.ctas ?? [],
    hashtags: imageAdCopy?.hashtags ?? [],
  };

  await launchRepository.saveAnalysisResult(adId, adCopyData, brandContext);
  await launchRepository.updateStep(adId, 'analysis', { status: 'COMPLETED', completedAt: new Date() });

  logger.info('[ANALYSIS] Saved to DB', { adId });

  // ── Step 4: Always persist all 3 prompts to DB ───────────────────────────
  // Store video prompt clean (no embedded script) so frontend can show/edit each separately.
  // Script is stored as its own field.
  const scriptText = adScript
    ? `HOOK: ${adScript.hook}\n\nPROBLEM: ${adScript.problem}\n\nREVEAL: ${adScript.reveal}\n\nPROOF: ${adScript.proof}\n\nCTA: ${adScript.cta}\n\nFULL SCRIPT: ${adScript.fullScript}\n\nHOOK VARIANTS:\n${adScript.hookVariants?.join('\n') ?? ''}\n\nDELIVERY NOTES: ${adScript.deliveryNotes ?? ''}`
    : undefined;

  // Video prompt sent to Seedance includes the script block embedded
  const videoPromptWithScript = adScript
    ? `${videoPrompt}\n\n=== CREATOR SCRIPT (WORD FOR WORD) ===\n[0-2s] HOOK: "${adScript.hook}"\n[2-5s] PROBLEM: "${adScript.problem}"\n[5-8s] REVEAL: "${adScript.reveal}"\n[8-9s] PROOF: "${adScript.proof}"\n[9-10s] CTA: "${adScript.cta}"\nFULL SCRIPT: "${adScript.fullScript}"`
    : videoPrompt;

  await launchRepository.saveGeneratedPrompts(adId, imagePrompt, videoPrompt, scriptText);
  logger.info('[ANALYSIS] Prompts saved to DB', {
    adId,
    imagePromptChars: imagePrompt.length,
    videoPromptChars: videoPrompt.length,
    hasScript: !!scriptText,
  });

  // ── Step 5: Route based on competitor presence ────────────────────────────
  // if (competitors.length === 0) {
  //   logger.info('[ANALYSIS] No competitors — awaiting user review', { adId });
  //   return;
  // }

  // Queue generation jobs immediately (user review step bypassed)
  logger.info('[ANALYSIS] Queuing generation jobs', { adId, competitors });

  if (includesImage && imageAdCopy && imagePrompt) {
    const chainVideo = includesVideo && !!videoAdCopy && !!videoPromptWithScript;

    await imageQueue.add(
      'generate-image',
      {
        adId,
        analysisId: analysis.id,
        adCopy: imageAdCopy,
        brandContext,
        finalPrompt: finalImagePrompt,
        finalPrompts: editPrompts.length > 0 ? editPrompts : undefined,
        sourceWebsiteImageUrl,
        sourceWebsiteImageUrls: allScreenshots.length > 0 ? allScreenshots : undefined,
        imageOptions: {
          width: 1024,
          height: 1536,
          numImages: dynamicNumImages,
          guidanceScale: 3.5,
        },
        chainVideo,
        videoJobData: chainVideo
          ? {
              adCopy: videoAdCopy!,
              finalPrompt: videoPromptWithScript,
              videoOptions: { duration: 15, aspectRatio: '9:16' },
            }
          : undefined,
      },
      { jobId: uuidv4() }
    );

    await launchRepository.updateStep(adId, 'image', { status: 'PENDING' });
    logger.info('[ANALYSIS] Image job queued', { adId, chainVideo });
  }

  // if (includesVideo && videoAdCopy && videoPromptWithScript && !includesImage) {
  //   await videoQueue.add(
  //     'generate-video',
  //     {
  //       adId,
  //       analysisId: analysis.id,
  //       adCopy: videoAdCopy,
  //       brandContext,
  //       finalPrompt: videoPromptWithScript,
  //       videoOptions: { duration: 15, aspectRatio: '9:16' },
  //     },
  //     { jobId: uuidv4() }
  //   );

  //   await launchRepository.updateStep(adId, 'video', { status: 'PENDING' });
  //   logger.info('[ANALYSIS] Video-only job queued', { adId });
  // }

  if (!includesImage && !includesVideo) {
    await tryQueuePublish(adId);
    return;
  }

  await launchRepository.setGenerationStatus(adId, 'GENERATING');
  logger.info('[ANALYSIS] Generation jobs queued', { adId, includesImage, includesVideo });
}

export function startAnalysisWorker(): Worker<AnalysisJobData> {
  const worker = new Worker<AnalysisJobData>(QUEUE_NAMES.ANALYSIS, processAnalysisJob, {
    connection: redisConnection,
    concurrency: 3,
    lockDuration: 180_000,  // agent can take up to 3 min
    lockRenewTime: 20_000,
  });

  worker.on('completed', (job) => {
    logger.info('[ANALYSIS] Worker job completed', { jobId: job.id, adId: job.data.adId });
  });

  worker.on('failed', async (job, err) => {
    logger.error('[ANALYSIS] Worker job failed', {
      jobId: job?.id,
      adId: job?.data.adId,
      err: err.message,
      attempt: job?.attemptsMade,
    });

    const isFinal = job && job.attemptsMade >= (job.opts.attempts ?? 1);
    if (isFinal && job.data.adId) {
      const adId = job.data.adId;
      await launchRepository.updateStep(adId, 'analysis', { status: 'FAILED', error: err.message });
      await launchRepository.updateStep(adId, 'image', { status: 'FAILED' }).catch(() => undefined);
      await launchRepository.updateStep(adId, 'video', { status: 'FAILED' }).catch(() => undefined);
      await tryQueuePublish(adId).catch(() => undefined);
    }
  });

  logger.info('[ANALYSIS] Worker started', { maxToolCalls: process.env['AGENT_MAX_TOOL_CALLS'] ?? '20' });
  return worker;
}
