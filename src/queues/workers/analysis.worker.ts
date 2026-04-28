import { Worker } from 'bullmq';
import { v4 as uuidv4 } from 'uuid';
import { redisConnection, QUEUE_NAMES } from '../queue.config';
import { analysisService } from '../../modules/analysis/analysis.service';
import { imageQueue } from '../image.queue';
import { videoQueue } from '../video.queue';
import { launchRepository } from '../../repositories/launch.repository';
import { tryQueuePublish } from '../orchestrator';
import { logger } from '../../config/logger';
import type { AnalysisJobData, BrandContext } from '../../types/jobs';
import type { Job } from 'bullmq';

async function processAnalysisJob(job: Job<AnalysisJobData>): Promise<void> {
  const { adId, campaignId, url, formats, imageOptions } = job.data;

  logger.info('Starting analysis job', { adId, url });
  await launchRepository.updateStep(adId, 'analysis', { status: 'PROCESSING', startedAt: new Date() });

  const analysis = await analysisService.create(url);

  // logger.info('[ANALYSIS] Raw extended fields', {
  //   adId,
  //   brandVoice: analysis._extended?.brandVoice,
  //   socialProofHighlight: analysis._extended?.socialProofHighlight,
  //   offerMechanics: analysis._extended?.offerMechanics,
  //   emotionalHooks: analysis._extended?.emotionalHooks,
  //   audienceLifestyle: analysis._extended?.audienceLifestyle,
  //   audienceAspirations: analysis._extended?.audienceAspirations,
  //   competitorPositioning: analysis._extended?.competitorPositioning,
  //   productVisualAppearance: analysis._extended?.productVisualAppearance,
  //   productGuarantee: analysis._extended?.productGuarantee,
  //   ugcPotential: analysis._extended?.ugcPotential,
  //   visualIntelligence: analysis.visualIntelligence,
  // });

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
      analysis.audience.ageRange,
      ...analysis.audience.interests.slice(0, 3),
      ...analysis.audience.demographics.slice(0, 2),
    ]
      .filter(Boolean)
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

  if (includesImage && imageAdCopy) {
    const jobId = uuidv4();
    await imageQueue.add(
      'generate-image',
      {
        adId,
        analysisId: analysis.id,
        adCopy: imageAdCopy,
        brandContext,
        imageOptions: { width: 1024, height: 1024, numImages: imageOptions.numImages, guidanceScale: 3.5 },
      },
      { jobId }
    );
    await launchRepository.updateStep(adId, 'image', { status: 'PENDING', startedAt: undefined });
  }

  if (includesVideo && videoAdCopy) {
    const jobId = uuidv4();
    await videoQueue.add(
      'generate-video',
      {
        adId,
        analysisId: analysis.id,
        adCopy: videoAdCopy,
        brandContext,
        videoOptions: { duration: 5, aspectRatio: '16:9' },
      },
      { jobId }
    );
    await launchRepository.updateStep(adId, 'video', { status: 'PENDING', startedAt: undefined });
  }

  logger.info('Analysis done — generation jobs queued', { adId, campaignId, includesImage, includesVideo });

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
