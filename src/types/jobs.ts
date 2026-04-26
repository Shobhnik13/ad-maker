import type { AdCopy, MetaTargeting } from './models';

export interface BrandContext {
  name: string;
  tagline: string | null;
  tone: string;
  primaryColor: string | null;
  usps: string[];
  keywords: string[];
  primaryProduct: string | null;
  audience: string;
}

export interface ImageGenerationJobData {
  adId: string;
  analysisId: string;
  adCopy: AdCopy;
  brandContext: BrandContext;
  falRequestId?: string;
  imageOptions: {
    width: number;
    height: number;
    numImages: number;
    guidanceScale: number;
  };
}

export interface VideoGenerationJobData {
  adId: string;
  analysisId: string;
  adCopy: AdCopy;
  brandContext: BrandContext;
  falRequestId?: string;
  sourceImageUrl?: string;
  videoOptions: {
    duration: 5 | 10 | 15;
    aspectRatio: '16:9' | '9:16' | '1:1';
  };
}

export interface MetaPublishJobData {
  internalCampaignId: string;
  adId: string;
  metaAccountId: string;
  campaignParams: {
    name: string;
    objective: string;
    status: string;
  };
  adSetParams: {
    name: string;
    dailyBudget: number;
    bidStrategy: string;
    targeting: MetaTargeting;
    startTime: string;
    endTime: string | null;
  };
  completedSteps?: string[];
}

export type JobName = 'generate-image' | 'generate-video' | 'publish-campaign';
