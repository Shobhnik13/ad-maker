import { Launch, type LaunchDocument } from '../models/Launch';
import type { BrandContext } from '../types/jobs';

export interface CreateLaunchInput {
  adId: string;
  campaignId: string;
  userId?: string;
  url: string;
  campaignName: string;
  formats: string[];
  objective: string;
  dailyBudget: number;
  settings: {
    bidStrategy: string;
    targeting: object;
    schedule: { startTime: string; endTime: string | null };
  };
}

export interface AdCopyData {
  headlines: string[];
  descriptions: string[];
  ctas: string[];
  hashtags: string[];
}

export type MetaIds = {
  metaCampaignId?: string | null;
  metaAdSetId?: string | null;
  metaCreativeId?: string | null;
  metaAdId?: string | null;
};

class LaunchRepository {
  async create(input: CreateLaunchInput): Promise<LaunchDocument> {
    const includesImage = input.formats.includes('SINGLE_IMAGE');
    const includesVideo = input.formats.includes('VIDEO');

    const doc = await Launch.create({
      adId: input.adId,
      campaignId: input.campaignId,
      userId: input.userId ?? 'default',
      url: input.url,
      campaignName: input.campaignName,
      formats: input.formats,
      objective: input.objective,
      dailyBudget: input.dailyBudget,
      settings: input.settings,
      steps: {
        analysis: { status: 'PENDING' },
        image: includesImage ? { status: 'PENDING', urls: [] } : null,
        video: includesVideo ? { status: 'PENDING' } : null,
        campaign: { status: 'PENDING' },
      },
      metaIds: {
        metaCampaignId: null,
        metaAdSetId: null,
        metaCreativeId: null,
        metaAdId: null,
      },
    });
    return doc;
  }

  async findByAdId(adId: string): Promise<LaunchDocument | null> {
    return Launch.findOne({ adId }).lean<LaunchDocument>();
  }

  async findAll(userId?: string): Promise<LaunchDocument[]> {
    const query = userId ? { userId } : {};
    return Launch.find(query).sort({ createdAt: -1 }).lean<LaunchDocument[]>();
  }

  async findAllStatuses(userId?: string): Promise<object[]> {
    const query = userId ? { userId } : {};
    const docs = await Launch.find(query)
      .sort({ createdAt: -1 })
      .select('adId campaignName url generationStatus createdAt steps.analysis.status steps.image.status steps.image.urls steps.video.status steps.video.url')
      .lean();

    return (docs as unknown as Record<string, unknown>[]).map((d) => {
      const steps = d.steps as Record<string, Record<string, unknown>> | undefined;
      const imageStep = steps?.image;
      const videoStep = steps?.video;
      return {
        adId: d.adId,
        campaignName: d.campaignName,
        url: d.url,
        generationStatus: d.generationStatus ?? 'PENDING',
        createdAt: d.createdAt,
        steps: {
          analysis: steps?.analysis?.status ?? 'PENDING',
          image: imageStep?.status ?? null,
          video: videoStep?.status ?? null,
        },
        imageUrls: imageStep?.status === 'COMPLETED' ? (imageStep.urls ?? []) : [],
        videoUrl: videoStep?.status === 'COMPLETED' ? (videoStep.url ?? null) : null,
      };
    });
  }

  async updateStep(
    adId: string,
    step: 'analysis' | 'image' | 'video' | 'campaign',
    patch: Record<string, unknown>
  ): Promise<void> {
    const setFields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(patch)) {
      setFields[`steps.${step}.${k}`] = v;
    }
    await Launch.updateOne({ adId }, { $set: setFields });
  }

  async saveAnalysisResult(adId: string, adCopy: AdCopyData, brandContext: BrandContext): Promise<void> {
    await Launch.updateOne(
      { adId },
      {
        $set: {
          adCopy,
          brandContext,
          'steps.analysis.status': 'COMPLETED',
          'steps.analysis.completedAt': new Date(),
        },
      }
    );
  }

  async saveGeneratedPrompts(adId: string, imagePrompt: string, videoPrompt: string, adScript?: string): Promise<void> {
    await Launch.updateOne(
      { adId },
      {
        $set: {
          generatedImagePrompt: imagePrompt,
          generatedVideoPrompt: videoPrompt,
          ...(adScript !== undefined && { generatedAdScript: adScript }),
          generationStatus: 'AWAITING_PROMPT',
        },
      }
    );
  }

  async saveFinalPromptsAndStart(adId: string, imagePrompt: string, videoPrompt: string): Promise<void> {
    await Launch.updateOne(
      { adId },
      {
        $set: {
          finalImagePrompt: imagePrompt,
          finalVideoPrompt: videoPrompt,
          generationStatus: 'GENERATING',
        },
      }
    );
  }

  async setGenerationStatus(
    adId: string,
    status: 'PENDING' | 'AWAITING_PROMPT' | 'GENERATING' | 'DONE' | 'FAILED'
  ): Promise<void> {
    await Launch.updateOne({ adId }, { $set: { generationStatus: status } });
  }

  async updateMetaIds(adId: string, metaIds: MetaIds): Promise<void> {
    const setFields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(metaIds)) {
      setFields[`metaIds.${k}`] = v;
    }
    await Launch.updateOne({ adId }, { $set: setFields });
  }
}

export const launchRepository = new LaunchRepository();
