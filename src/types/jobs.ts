import type { AdCopy, MetaTargeting } from './models';

export interface AnalysisJobData {
  adId: string;
  campaignId: string;
  url: string;
  formats: Array<'SINGLE_IMAGE' | 'VIDEO'>;
  imageOptions: { numImages: number };
  publishData: Omit<MetaPublishJobData, 'completedSteps'>;
}

export interface BrandContext {
  name: string;
  tagline: string | null;
  tone: string;
  primaryColor: string | null;
  usps: string[];
  keywords: string[];
  primaryProduct: string | null;
  audience: string;
  // Visual intelligence — what to actually show in the creative
  productAppearance: string | null;
  idealScene: string | null;
  customerProfile: string | null;
  emotionalMood: string | null;
  settingKeywords: string[];
  // Extended intelligence from deep analysis
  brandVoice: string | null;
  socialProofHighlight: string | null;
  audienceLifestyle: string | null;
  painPoints: string[];
  aspirations: string[];
  emotionalHooks: string[];      // fear triggers + aspiration triggers combined
  offerHighlight: string | null; // e.g. "30-day money back guarantee"
  competitorInsights: string | null; // filled after competitor ad scraping
  ugcPotential: string | null;   // high | medium | low
}

export interface ImageGenerationJobData {
  adId: string;
  analysisId: string;
  adCopy: AdCopy;
  brandContext: BrandContext;
  finalPrompt?: string;
  finalPrompts?: string[];
  sourceWebsiteImageUrl?: string;
  sourceWebsiteImageUrls?: string[];
  imageOptions: {
    width: number;
    height: number;
    numImages: number;
    guidanceScale: number;
  };
  chainVideo?: boolean;
  videoJobData?: {
    adCopy: AdCopy;
    finalPrompt: string;
    videoOptions: { duration: 5 | 10 | 15; aspectRatio: '16:9' | '9:16' | '1:1' };
  };
}

export interface VideoGenerationJobData {
  adId: string;
  analysisId: string;
  adCopy: AdCopy;
  brandContext: BrandContext;
  finalPrompt?: string;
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
