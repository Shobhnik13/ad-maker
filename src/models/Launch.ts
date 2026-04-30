import { Schema, model, type Document, type Types } from 'mongoose';

export interface StepState {
  status: string;
  startedAt?: Date;
  completedAt?: Date;
  error?: string;
}

export interface ImageStepState extends StepState {
  urls: string[];
}

export interface VideoStepState extends StepState {
  url?: string;
  thumbnailUrl?: string;
  durationSeconds?: number;
}

export interface LaunchDocument extends Document {
  _id: Types.ObjectId;
  adId: string;
  campaignId: string;
  userId: string;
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
  steps: {
    analysis: StepState;
    image: ImageStepState | null;
    video: VideoStepState | null;
    campaign: StepState;
  };
  adCopy?: {
    headlines: string[];
    descriptions: string[];
    ctas: string[];
    hashtags: string[];
  };
  brandContext?: object;
  generatedImagePrompt?: string | null;
  generatedVideoPrompt?: string | null;
  generatedAdScript?: string | null;
  finalImagePrompt?: string | null;
  finalVideoPrompt?: string | null;
  generationStatus?: 'PENDING' | 'AWAITING_PROMPT' | 'GENERATING' | 'DONE' | 'FAILED';
  metaIds: {
    metaCampaignId: string | null;
    metaAdSetId: string | null;
    metaCreativeId: string | null;
    metaAdId: string | null;
  };
  createdAt: Date;
  updatedAt: Date;
}

const stepStateSchema = new Schema<StepState>(
  {
    status: { type: String, required: true },
    startedAt: Date,
    completedAt: Date,
    error: String,
  },
  { _id: false }
);

const imageStepSchema = new Schema<ImageStepState>(
  {
    status: { type: String, required: true },
    urls: { type: [String], default: [] },
    startedAt: Date,
    completedAt: Date,
    error: String,
  },
  { _id: false }
);

const videoStepSchema = new Schema<VideoStepState>(
  {
    status: { type: String, required: true },
    url: String,
    thumbnailUrl: String,
    durationSeconds: Number,
    startedAt: Date,
    completedAt: Date,
    error: String,
  },
  { _id: false }
);

const launchSchema = new Schema<LaunchDocument>(
  {
    adId: { type: String, required: true, unique: true },
    campaignId: { type: String, required: true },
    userId: { type: String, required: true, default: 'default' },
    url: { type: String, required: true },
    campaignName: { type: String, required: true },
    formats: { type: [String], required: true },
    objective: { type: String, required: true },
    dailyBudget: { type: Number, required: true },
    settings: {
      bidStrategy: String,
      targeting: { type: Schema.Types.Mixed },
      schedule: {
        startTime: String,
        endTime: String,
      },
    },
    steps: {
      analysis: { type: stepStateSchema, required: true },
      image: { type: imageStepSchema, default: null },
      video: { type: videoStepSchema, default: null },
      campaign: { type: stepStateSchema, required: true },
    },
    adCopy: {
      headlines: [String],
      descriptions: [String],
      ctas: [String],
      hashtags: [String],
    },
    brandContext: { type: Schema.Types.Mixed },
    generatedImagePrompt: { type: String, default: null },
    generatedVideoPrompt: { type: String, default: null },
    generatedAdScript: { type: String, default: null },
    finalImagePrompt: { type: String, default: null },
    finalVideoPrompt: { type: String, default: null },
    generationStatus: {
      type: String,
      enum: ['PENDING', 'AWAITING_PROMPT', 'GENERATING', 'DONE', 'FAILED'],
      default: 'PENDING',
    },
    metaIds: {
      metaCampaignId: { type: String, default: null },
      metaAdSetId: { type: String, default: null },
      metaCreativeId: { type: String, default: null },
      metaAdId: { type: String, default: null },
    },
  },
  { timestamps: true }
);

launchSchema.index({ adId: 1 }, { unique: true });
launchSchema.index({ userId: 1, createdAt: -1 });
launchSchema.index({ createdAt: -1 });

export const Launch = model<LaunchDocument>('Launch', launchSchema);
