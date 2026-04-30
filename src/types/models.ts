export type AdFormat = 'SINGLE_IMAGE' | 'VIDEO';

export type CallToAction =
  | 'SHOP_NOW'
  | 'LEARN_MORE'
  | 'SIGN_UP'
  | 'GET_OFFER'
  | 'CONTACT_US'
  | 'BOOK_NOW'
  | 'DOWNLOAD'
  | 'WATCH_MORE';

export type AdStatus =
  | 'PENDING'
  | 'IMAGE_GENERATING'
  | 'VIDEO_GENERATING'
  | 'IMAGE_READY'
  | 'VIDEO_READY'
  | 'COMPLETED'
  | 'FAILED';

export type PublishStatus = 'PENDING' | 'PUBLISHING' | 'PUBLISHED' | 'FAILED';

export type MetaStatus = 'ACTIVE' | 'PAUSED' | 'DELETED' | 'ARCHIVED';

export interface AdCopy {
  format: AdFormat;
  headlines: string[];
  descriptions: string[];
  ctas: CallToAction[];
  hashtags: string[];
}

export interface VisualIntelligence {
  productAppearance: string | null;
  idealScene: string | null;
  customerProfile: string | null;
  emotionalMood: string | null;
  settingKeywords: string[];
}

export interface AnalysisExtended {
  brandVoice: string | null;
  socialProofHighlight: string | null;
  ugcPotential: string | null;
  offerMechanics: {
    hasDiscount?: boolean;
    discountDetails?: string;
    hasGuarantee?: boolean;
    guaranteeDetails?: string;
    hasFreeShipping?: boolean;
    freeShippingThreshold?: string;
    urgencyLanguage?: string[];
  } | null;
  emotionalHooks: {
    fearTriggers?: string[];
    aspirationTriggers?: string[];
    identityStatements?: string[];
    outcomeStatements?: string[];
  } | null;
  competitorPositioning: {
    competitors?: string[];
    differentiators?: string[];
    targetedComparisons?: string[];
  } | null;
  audienceLifestyle: string | null;
  audienceAspirations: string[];
  audienceObjestions: string[];
  productVisualAppearance: string | null;
  productGuarantee: string | null;
  ctaLanguage: string[];
  competitiveIntel?: {
    userComplaints: string[];
    unmetNeeds: string[];
    featureGaps: string[];
    userExpectations: string[];
    competitorInsightsSummary: string | null;
  };
}

export interface AdScript {
  hook: string;
  problem: string;
  reveal: string;
  proof: string;
  cta: string;
  fullScript: string;
  hookVariants?: string[];
  deliveryNotes?: string;
}

export interface AgentPrompts {
  competitors: string[];   // real competitor names found during research
  imagePrompt: string;     // complete DALL-E / fal.ai prompt
  videoPrompt: string;     // complete Seedance video prompt
  adScript: AdScript;      // word-for-word creator script
}

export interface WebsiteAnalysis {
  id: string;
  url: string;
  createdAt: string;
  brand: {
    name: string;
    tagline: string | null;
    tone: 'professional' | 'playful' | 'luxury' | 'minimalist' | 'bold';
    primaryColor: string | null;
  };
  products: Array<{
    name: string;
    description: string;
    keyFeatures: string[];
    priceRange: string | null;
  }>;
  audience: {
    ageRange: string | null;
    interests: string[];
    painPoints: string[];
    demographics: string[];
  };
  usps: string[];
  keywords: string[];
  adCopies: AdCopy[];
  visualIntelligence?: VisualIntelligence;
  agentPrompts?: AgentPrompts;
  _extended?: AnalysisExtended;
}

export interface ImageJob {
  jobId: string;
  falRequestId: string | null;
  status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
  imageUrl: string | null;
  thumbnailUrl: string | null;
  seed: number | null;
}

export interface VideoJob {
  jobId: string;
  falRequestId: string | null;
  status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
  videoUrl: string | null;
  thumbnailUrl: string | null;
  durationSeconds: number | null;
}

export interface GeneratedAd {
  id: string;
  analysisId: string;
  status: AdStatus;
  createdAt: string;
  updatedAt: string;
  imageJobs: ImageJob[];
  videoJobs: VideoJob[];
  selectedImageUrl: string | null;
  selectedVideoUrl: string | null;
  adCopy: AdCopy;
}

export interface MetaTargeting {
  ageMin: number;
  ageMax: number;
  genders: Array<1 | 2>;
  geoLocations: {
    countries?: string[];
    cities?: Array<{ key: string; name: string; radius: number }>;
  };
  interests?: Array<{ id: string; name: string }>;
  behaviors?: Array<{ id: string; name: string }>;
}

export interface MetaCampaign {
  id: string;
  adId: string;
  name: string;
  publishStatus: PublishStatus;
  createdAt: string;
  updatedAt: string;
  meta: {
    campaignId: string | null;
    adSetId: string | null;
    adId: string | null;
    creativeId: string | null;
    accountId: string;
    status: MetaStatus | null;
  };
  settings: {
    objective: string;
    dailyBudget: number;
    bidStrategy: string;
    targeting: MetaTargeting;
    schedule: {
      startTime: string;
      endTime: string | null;
    };
  };
}

export interface InsightMetric {
  date: string;
  campaignId: string;
  adSetId: string | null;
  adId: string | null;
  impressions: number;
  clicks: number;
  uniqueClicks: number;
  spend: number;
  reach: number;
  frequency: number;
  ctr: number;
  cpc: number;
  cpm: number;
  cpp: number;
  roas: number | null;
  actions: Array<{ actionType: string; value: string }>;
}

export interface MetricsSummary {
  dateRange: { since: string; until: string };
  totalCampaigns: number;
  totalSpend: number;
  totalImpressions: number;
  totalClicks: number;
  averageCTR: number;
  averageCPM: number;
  topPerformingCampaignId: string | null;
}
