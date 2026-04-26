import { getMetaApi, getAdAccountId } from './meta.client';
import { logger } from '../../config/logger';
import { ExternalServiceError } from '../../errors/ExternalServiceError';
import type { MetaTargeting } from '../../types/models';
import { withRetry } from '../../utils/retry';

export interface CreateCampaignParams {
  name: string;
  objective: string;
  status?: string;
}

export interface CreateAdSetParams {
  name: string;
  dailyBudget: number;
  bidStrategy: string;
  targeting: MetaTargeting;
  startTime: string;
  endTime: string | null;
}

export interface CreateAdParams {
  name: string;
  status?: string;
}

interface MetaApiResult {
  id: string;
}

export class MetaCampaignService {
  async createCampaign(params: CreateCampaignParams): Promise<string> {
    logger.info('Creating Meta campaign', { name: params.name, objective: params.objective });

    return withRetry(
      async () => {
        const sdk = getMetaApi();
        const accountId = getAdAccountId();
        const { AdAccount, Campaign } = sdk;

        const account = new AdAccount(accountId);
        const result = await account.createCampaign([Campaign.Fields.id], {
          [Campaign.Fields.name]: params.name,
          [Campaign.Fields.objective]: params.objective,
          [Campaign.Fields.status]: params.status ?? 'PAUSED',
          [Campaign.Fields.special_ad_categories]: [],
        }) as MetaApiResult;

        logger.info('Meta campaign created', { campaignId: result.id });
        return result.id;
      },
      { attempts: 3, initialDelayMs: 2000 }
    ).catch((err) => {
      throw new ExternalServiceError('Meta Ads', 'Campaign creation failed', {
        cause: err instanceof Error ? err : undefined,
      });
    });
  }

  async createAdSet(campaignId: string, params: CreateAdSetParams): Promise<string> {
    logger.info('Creating Meta ad set', { campaignId, name: params.name });

    return withRetry(
      async () => {
        const sdk = getMetaApi();
        const accountId = getAdAccountId();
        const { AdAccount, AdSet } = sdk;

        const account = new AdAccount(accountId);

        const targeting: Record<string, unknown> = {
          age_min: params.targeting.ageMin,
          age_max: params.targeting.ageMax,
          geo_locations: params.targeting.geoLocations,
        };

        if (params.targeting.genders?.length) {
          targeting['genders'] = params.targeting.genders;
        }
        if (params.targeting.interests?.length) {
          targeting['interests'] = params.targeting.interests;
        }

        const adSetParams: Record<string, unknown> = {
          [AdSet.Fields.name]: params.name,
          [AdSet.Fields.campaign_id]: campaignId,
          [AdSet.Fields.daily_budget]: params.dailyBudget,
          [AdSet.Fields.bid_strategy]: params.bidStrategy ?? 'LOWEST_COST_WITHOUT_CAP',
          [AdSet.Fields.billing_event]: 'IMPRESSIONS',
          [AdSet.Fields.optimization_goal]: 'REACH',
          [AdSet.Fields.targeting]: targeting,
          [AdSet.Fields.status]: 'PAUSED',
          [AdSet.Fields.start_time]: params.startTime,
        };

        if (params.endTime) {
          adSetParams[AdSet.Fields.end_time] = params.endTime;
        }

        const result = await account.createAdSet([AdSet.Fields.id], adSetParams) as MetaApiResult;

        logger.info('Meta ad set created', { adSetId: result.id });
        return result.id;
      },
      { attempts: 3, initialDelayMs: 2000 }
    ).catch((err) => {
      throw new ExternalServiceError('Meta Ads', 'Ad set creation failed', {
        cause: err instanceof Error ? err : undefined,
      });
    });
  }

  async createAdCreative(
    pageId: string,
    imageUrl: string | null,
    videoUrl: string | null,
    headline: string,
    description: string,
    websiteUrl: string,
    cta: string
  ): Promise<string> {
    logger.info('Creating Meta ad creative');

    return withRetry(
      async () => {
        const sdk = getMetaApi();
        const accountId = getAdAccountId();
        const { AdAccount, AdCreative } = sdk;

        const account = new AdAccount(accountId);

        let objectStorySpec: Record<string, unknown>;

        if (videoUrl) {
          const videoId = await this.uploadVideo(videoUrl);
          objectStorySpec = {
            page_id: pageId,
            video_data: {
              video_id: videoId,
              title: headline,
              message: description,
              call_to_action: {
                type: cta,
                value: { link: websiteUrl },
              },
            },
          };
        } else if (imageUrl) {
          objectStorySpec = {
            page_id: pageId,
            link_data: {
              image_url: imageUrl,
              link: websiteUrl,
              message: description,
              name: headline,
              call_to_action: {
                type: cta,
                value: { link: websiteUrl },
              },
            },
          };
        } else {
          throw new Error('Either imageUrl or videoUrl is required for creative');
        }

        const result = await account.createAdCreative([AdCreative.Fields.id], {
          [AdCreative.Fields.name]: `Creative - ${headline}`,
          [AdCreative.Fields.object_story_spec]: objectStorySpec,
        }) as MetaApiResult;

        logger.info('Meta ad creative created', { creativeId: result.id });
        return result.id;
      },
      { attempts: 3, initialDelayMs: 2000 }
    ).catch((err) => {
      throw new ExternalServiceError('Meta Ads', 'Ad creative creation failed', {
        cause: err instanceof Error ? err : undefined,
      });
    });
  }

  private async uploadVideo(videoUrl: string): Promise<string> {
    const sdk = getMetaApi();
    const accountId = getAdAccountId();
    const { AdAccount, AdVideo } = sdk;
    const account = new AdAccount(accountId);

    const result = await account.createAdVideo([AdVideo.Fields.id], {
      file_url: videoUrl,
    }) as MetaApiResult;

    return result.id;
  }

  async createAd(adSetId: string, creativeId: string, params: CreateAdParams): Promise<string> {
    logger.info('Creating Meta ad', { adSetId, creativeId });

    return withRetry(
      async () => {
        const sdk = getMetaApi();
        const accountId = getAdAccountId();
        const { AdAccount, Ad } = sdk;

        const account = new AdAccount(accountId);
        const result = await account.createAd([Ad.Fields.id], {
          [Ad.Fields.name]: params.name,
          [Ad.Fields.adset_id]: adSetId,
          [Ad.Fields.creative]: { creative_id: creativeId },
          [Ad.Fields.status]: params.status ?? 'ACTIVE',
        }) as MetaApiResult;

        logger.info('Meta ad created', { adId: result.id });
        return result.id;
      },
      { attempts: 3, initialDelayMs: 2000 }
    ).catch((err) => {
      throw new ExternalServiceError('Meta Ads', 'Ad creation failed', {
        cause: err instanceof Error ? err : undefined,
      });
    });
  }

  async updateCampaignStatus(metaCampaignId: string, status: 'ACTIVE' | 'PAUSED'): Promise<void> {
    const sdk = getMetaApi();
    const { Campaign } = sdk;
    const campaign = new Campaign(metaCampaignId);
    await campaign.update([Campaign.Fields.status], {
      [Campaign.Fields.status]: status,
    });
  }
}

export const metaCampaignService = new MetaCampaignService();
