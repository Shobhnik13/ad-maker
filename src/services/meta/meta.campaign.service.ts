import { getMetaApi, getAdAccountId } from './meta.client';
import { logger } from '../../config/logger';
import { ExternalServiceError } from '../../errors/ExternalServiceError';
import { config } from '../../config/index';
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

interface AdImagesResponse {
  images?: Record<string, { hash: string; url: string }>;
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
          is_adset_budget_sharing_enabled: false,
        }) as MetaApiResult;

        logger.info('Meta campaign created', { campaignId: result.id });
        return result.id;
      },
      { attempts: 3, initialDelayMs: 2000 }
    ).catch((err) => {
      const detail = (err as Record<string, unknown>)?.['response']
        ? JSON.stringify((err as Record<string, unknown>)['response'])
        : err?.message ?? String(err);
      logger.error('Meta campaign creation error detail', { detail });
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
        if (params.targeting.genders?.length) targeting['genders'] = params.targeting.genders;
        if (params.targeting.interests?.length) targeting['flexible_spec'] = [{ interests: params.targeting.interests }];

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
        if (params.endTime) adSetParams[AdSet.Fields.end_time] = params.endTime;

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

  // Uploads an image to Meta AdImages API and returns the image hash.
  // Accepts either a local path (/images/xxx.png) or a remote https:// URL.
  async uploadImage(imageUrlOrPath: string): Promise<string> {
    const accountId = getAdAccountId();
    const endpoint = `https://graph.facebook.com/${config.meta.apiVersion}/${accountId}/adimages`;

    logger.info('Uploading image to Meta AdImages', { source: imageUrlOrPath.slice(0, 60) });

    let response: Response;

    if (imageUrlOrPath.startsWith('data:image/')) {
      const commaIdx = imageUrlOrPath.indexOf(',');
      const header = imageUrlOrPath.slice(0, commaIdx);
      const b64 = imageUrlOrPath.slice(commaIdx + 1);
      const mimeType = header.match(/data:([^;]+)/)?.[1] ?? 'image/png';
      const ext = mimeType.split('/')[1] ?? 'png';
      const buffer = Buffer.from(b64, 'base64');

      const form = new FormData();
      form.append('access_token', config.meta.accessToken);
      form.append('filename', new Blob([buffer], { type: mimeType }), `image.${ext}`);
      response = await fetch(endpoint, { method: 'POST', body: form });
    } else {
      const form = new FormData();
      form.append('access_token', config.meta.accessToken);
      form.append('url', imageUrlOrPath);
      response = await fetch(endpoint, { method: 'POST', body: form });
    }

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Meta image upload failed (${response.status}): ${errText}`);
    }

    const data = await response.json() as AdImagesResponse;
    const images = data.images ?? {};
    const hash = Object.values(images)[0]?.hash;

    if (!hash) throw new Error('No image hash returned from Meta AdImages API');

    logger.info('Meta image uploaded', { hash });
    return hash;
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
    logger.info('Creating Meta ad creative', { hasImage: !!imageUrl, hasVideo: !!videoUrl });

    return withRetry(
      async () => {
        const sdk = getMetaApi();
        const accountId = getAdAccountId();
        const { AdAccount, AdCreative } = sdk;
        const account = new AdAccount(accountId);

        let objectStorySpec: Record<string, unknown>;

        if (videoUrl) {
          const videoId = await this.uploadVideo(videoUrl);
          // Video ads require a thumbnail — use the image if provided, otherwise upload video URL as image
          const thumbnailSource = imageUrl ?? videoUrl;
          const thumbnailHash = await this.uploadImage(thumbnailSource);
          objectStorySpec = {
            page_id: pageId,
            video_data: {
              video_id: videoId,
              image_hash: thumbnailHash,
              title: headline,
              message: description,
              call_to_action: {
                type: cta,
                value: { link: websiteUrl },
              },
            },
          };
        } else if (imageUrl) {
          // Meta requires image_hash — upload the image first
          const imageHash = await this.uploadImage(imageUrl);
          objectStorySpec = {
            page_id: pageId,
            link_data: {
              image_hash: imageHash,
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
          [AdCreative.Fields.name]: `Creative - ${headline.slice(0, 60)}`,
          [AdCreative.Fields.object_story_spec]: objectStorySpec,
        }) as MetaApiResult;

        logger.info('Meta ad creative created', { creativeId: result.id });
        return result.id;
      },
      { attempts: 3, initialDelayMs: 2000 }
    ).catch((err) => {
      const detail = (err as Record<string, unknown>)?.['response']
        ? JSON.stringify((err as Record<string, unknown>)['response'])
        : err?.message ?? String(err);
      logger.error('Meta creative creation error detail', { detail });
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
    logger.info('Meta campaign status updated', { metaCampaignId, status });
  }
}

export const metaCampaignService = new MetaCampaignService();
