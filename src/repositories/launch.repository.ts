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

  async updateMetaIds(adId: string, metaIds: MetaIds): Promise<void> {
    const setFields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(metaIds)) {
      setFields[`metaIds.${k}`] = v;
    }
    await Launch.updateOne({ adId }, { $set: setFields });
  }
}

export const launchRepository = new LaunchRepository();
