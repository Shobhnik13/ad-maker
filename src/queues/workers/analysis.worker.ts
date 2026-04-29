import { Worker } from 'bullmq';
import { v4 as uuidv4 } from 'uuid';
import { redisConnection, QUEUE_NAMES } from '../queue.config';
import { analysisService } from '../../modules/analysis/analysis.service';
import { openaiAnalysisService } from '../../services/openai/openai.analysis.service';
import { imageQueue } from '../image.queue';
import { videoQueue } from '../video.queue';
import { launchRepository } from '../../repositories/launch.repository';
import { tryQueuePublish } from '../orchestrator';
import { logger } from '../../config/logger';
import { serperService } from '../../services/serper/serper.service';
import { apifyService } from '../../services/apify/apify.service';
import { openaiCompetitorService } from '../../services/openai/openai.competitor.service';
import type { AnalysisJobData, BrandContext } from '../../types/jobs';
import type { Job } from 'bullmq';

async function processAnalysisJob(job: Job<AnalysisJobData>): Promise<void> {
  const { adId, url, formats, imageOptions } = job.data;

  logger.info('Starting analysis job', { adId, url });
  await launchRepository.updateStep(adId, 'analysis', { status: 'PROCESSING', startedAt: new Date() });

  const analysis = await analysisService.create(url);

  logger.info('[ANALYSIS] Raw extended fields', {
    adId,
    brandVoice: analysis._extended?.brandVoice,
    socialProofHighlight: analysis._extended?.socialProofHighlight,
    offerMechanics: analysis._extended?.offerMechanics,
    emotionalHooks: analysis._extended?.emotionalHooks,
    audienceLifestyle: analysis._extended?.audienceLifestyle,
    audienceAspirations: analysis._extended?.audienceAspirations,
    competitorPositioning: analysis._extended?.competitorPositioning,
    productVisualAppearance: analysis._extended?.productVisualAppearance,
    productGuarantee: analysis._extended?.productGuarantee,
    ugcPotential: analysis._extended?.ugcPotential,
    visualIntelligence: analysis.visualIntelligence,
  });

  const primaryProduct = analysis.products[0];
  const vi = analysis.visualIntelligence;
  const ext = analysis._extended;

  // Combine emotional hooks from extended analysis into a flat list
  const emotionalHooks = [
    ...(ext?.emotionalHooks?.fearTriggers ?? []),
    ...(ext?.emotionalHooks?.aspirationTriggers ?? []),
    ...(ext?.emotionalHooks?.identityStatements ?? []),
    ...(ext?.emotionalHooks?.outcomeStatements ?? []),
  ].slice(0, 6);

  // Best offer highlight to show in creative (guarantee > discount > shipping)
  const offerHighlight =
    ext?.offerMechanics?.guaranteeDetails ??
    ext?.offerMechanics?.discountDetails ??
    (ext?.offerMechanics?.hasFreeShipping ? ext.offerMechanics.freeShippingThreshold ?? 'Free shipping' : null);

  const brandContext: BrandContext = {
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
    competitorInsights: null,
    ugcPotential: ext?.ugcPotential ?? null,
  };

  logger.info('[ANALYSIS] BrandContext built', { adId, brandContext });

  // Serper primary — falls back to GPT-extracted competitors if Serper returns nothing
  let competitors = await serperService.searchCompetitors(brandContext.name, brandContext.keywords);
  if (competitors.length === 0) {
    competitors = (analysis._extended?.competitorPositioning?.competitors ?? [])
      .filter((c) => c && c !== 'null')
      .slice(0, 3);
    logger.info('[COMPETITOR] Serper empty, using GPT-extracted competitors', { adId, competitors });
  }
  logger.info('[COMPETITOR] Final competitor list', { adId, competitors });

  // Scrape competitor ads from Meta Ad Library via Apify — max 7 per competitor
  const competitorAds = await apifyService.scrapeCompetitorAds(competitors, 7);
  logger.info('[COMPETITOR] Ads scraped', { adId, total: competitorAds.length });

  const imageAdCopy = analysis.adCopies.find((c) => c.format === 'SINGLE_IMAGE') ?? analysis.adCopies[0];
  const videoAdCopy = analysis.adCopies.find((c) => c.format === 'VIDEO') ?? analysis.adCopies[0];
  const includesImage = formats.includes('SINGLE_IMAGE');
  const includesVideo = formats.includes('VIDEO');

  const adCopyData = {
    headlines: imageAdCopy?.headlines ?? videoAdCopy?.headlines ?? [],
    descriptions: imageAdCopy?.descriptions ?? videoAdCopy?.descriptions ?? [],
    ctas: imageAdCopy?.ctas ?? videoAdCopy?.ctas ?? [],
    hashtags: imageAdCopy?.hashtags ?? videoAdCopy?.hashtags ?? [],
  };

  logger.info('[ANALYSIS] Ad copies selected', { adId, imageAdCopy, videoAdCopy });

  await launchRepository.saveAnalysisResult(adId, adCopyData, brandContext);

  const imageAdCopyForPrompt = { headline: imageAdCopy?.headlines[0] ?? '', description: imageAdCopy?.descriptions[0] ?? '' };
  const videoAdCopyForPrompt = { headline: videoAdCopy?.headlines[0] ?? '', description: videoAdCopy?.descriptions[0] ?? '' };

  if (competitorAds.length > 0) {
    // Competitor ads found — enrich brandContext silently, queue generation directly
    logger.info('[COMPETITOR] Competitor ads found, running GPT analysis', { adId, count: competitorAds.length });
    const insights = await openaiCompetitorService.analyzeCompetitorAds(competitorAds, brandContext.name);
    if (insights) brandContext.competitorInsights = insights;

    const imagePrompt = includesImage && imageAdCopy
      ? await openaiAnalysisService.generateImagePrompt(brandContext, imageAdCopyForPrompt)
      : null;
    const videoPrompt = includesVideo && videoAdCopy
      ? await openaiAnalysisService.generateVideoPrompt(brandContext, videoAdCopyForPrompt, 5)
      : null;

    logger.info('[GENERATION] Competitor-enriched prompts ready, queuing workers', { adId });

    if (includesImage && imageAdCopy && imagePrompt) {
      const chainVideo = includesVideo && !!videoAdCopy && !!videoPrompt;
      await imageQueue.add('generate-image', {
        adId, analysisId: analysis.id, adCopy: imageAdCopy, brandContext, finalPrompt: imagePrompt,
        imageOptions: { width: 1024, height: 1536, numImages: imageOptions.numImages, guidanceScale: 3.5 },
        chainVideo,
        videoJobData: chainVideo ? { adCopy: videoAdCopy!, finalPrompt: videoPrompt!, videoOptions: { duration: 10, aspectRatio: '9:16' } } : undefined,
      }, { jobId: uuidv4() });
      await launchRepository.updateStep(adId, 'image', { status: 'PENDING' });
      if (chainVideo) logger.info('[GENERATION] Video chained after image (I2V)', { adId });
    }

    if (includesVideo && videoAdCopy && videoPrompt && !includesImage) {
      // Video-only campaign — use T2V directly
      await videoQueue.add('generate-video', {
        adId, analysisId: analysis.id, adCopy: videoAdCopy, brandContext, finalPrompt: videoPrompt,
        videoOptions: { duration: 10, aspectRatio: '9:16' },
      }, { jobId: uuidv4() });
      await launchRepository.updateStep(adId, 'video', { status: 'PENDING' });
    }

    await launchRepository.setGenerationStatus(adId, 'GENERATING');
    logger.info('[GENERATION] Jobs queued with competitor intelligence', { adId });

  } else {
    // No competitor ads — generate prompts and wait for user review
    logger.info('[GENERATION] No competitor ads, generating prompts for user review', { adId });

    const imagePrompt = includesImage && imageAdCopy
      ? await openaiAnalysisService.generateImagePrompt(brandContext, imageAdCopyForPrompt)
      : '';
    const videoPrompt = includesVideo && videoAdCopy
      ? await openaiAnalysisService.generateVideoPrompt(brandContext, videoAdCopyForPrompt, 5)
      : '';

    await launchRepository.saveGeneratedPrompts(adId, imagePrompt, videoPrompt);
    logger.info('[GENERATION] Prompts saved, awaiting user review', { adId });
  }

  if (!includesImage && !includesVideo) {
    await tryQueuePublish(adId);
  }
}

export function startAnalysisWorker(): Worker<AnalysisJobData> {
  const worker = new Worker<AnalysisJobData>(QUEUE_NAMES.ANALYSIS, processAnalysisJob, {
    connection: redisConnection,
    concurrency: 3,
    lockDuration: 120_000,
    lockRenewTime: 15_000,
  });

  worker.on('completed', (job) => {
    logger.info('Analysis worker job completed', { jobId: job.id, adId: job.data.adId });
  });

  worker.on('failed', async (job, err) => {
    logger.error('Analysis worker job failed', { jobId: job?.id, adId: job?.data.adId, err: err.message, attempt: job?.attemptsMade });
    const isFinal = job && job.attemptsMade >= (job.opts.attempts ?? 1);
    if (isFinal && job.data.adId) {
      const adId = job.data.adId;
      await launchRepository.updateStep(adId, 'analysis', { status: 'FAILED', error: err.message });
      await launchRepository.updateStep(adId, 'image', { status: 'FAILED' }).catch(() => undefined);
      await launchRepository.updateStep(adId, 'video', { status: 'FAILED' }).catch(() => undefined);
      await tryQueuePublish(adId).catch(() => undefined);
    }
  });

  logger.info('Analysis worker started');
  return worker;
}
