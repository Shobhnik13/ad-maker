import { Schema, model, type Document, type Types } from 'mongoose';

export type RunStatus =
  | 'PENDING'
  | 'ANALYZING'
  | 'BUILDING'
  | 'GENERATING'
  | 'AWAITING_REVIEW'
  | 'POSTING'
  | 'DONE'
  | 'PARTIAL'
  | 'FAILED';

export type StepStatus = 'PENDING' | 'IN_PROGRESS' | 'DONE' | 'FAILED';

export interface BrandAdStep {
  status: StepStatus;
  startedAt?: Date;
  completedAt?: Date;
  error?: string;
}

export interface AdImageResult {
  slug: string;
  url?: string;
  error?: string;
  usedEdit: boolean;
  approved: boolean;
}

export interface BrandAdRunDocument extends Document {
  _id: Types.ObjectId;
  runId: string;
  url: string;
  numAds: number;
  adStyle: string;
  runStatus: RunStatus;
  steps: {
    analyze: BrandAdStep;
    build: BrandAdStep;
    generate: BrandAdStep;
    post: BrandAdStep;
  };
  brandAnalysis: object | null;
  adConcepts: object[] | null;
  imageResults: AdImageResult[];
  metaResults: object[] | null;
  createdAt: Date;
  updatedAt: Date;
}

const brandAdStepSchema = new Schema<BrandAdStep>(
  {
    status: { type: String, required: true },
    startedAt: Date,
    completedAt: Date,
    error: String,
  },
  { _id: false },
);

const adImageResultSchema = new Schema<AdImageResult>(
  {
    slug: { type: String, required: true },
    url: String,
    error: String,
    usedEdit: { type: Boolean, default: false },
    approved: { type: Boolean, default: false },
  },
  { _id: false },
);

const defaultStep = (): BrandAdStep => ({ status: 'PENDING' });

const brandAdRunSchema = new Schema<BrandAdRunDocument>(
  {
    runId: { type: String, required: true, unique: true },
    url: { type: String, required: true },
    numAds: { type: Number, required: true },
    adStyle: { type: String, required: true },
    runStatus: {
      type: String,
      enum: ['PENDING', 'ANALYZING', 'BUILDING', 'GENERATING', 'AWAITING_REVIEW', 'POSTING', 'DONE', 'PARTIAL', 'FAILED'],
      default: 'PENDING',
    },
    steps: {
      analyze:  { type: brandAdStepSchema, required: true, default: defaultStep },
      build:    { type: brandAdStepSchema, required: true, default: defaultStep },
      generate: { type: brandAdStepSchema, required: true, default: defaultStep },
      post:     { type: brandAdStepSchema, required: true, default: defaultStep },
    },
    brandAnalysis: { type: Schema.Types.Mixed, default: null },
    adConcepts:    { type: Schema.Types.Mixed, default: null },
    imageResults:  { type: [adImageResultSchema], default: [] },
    metaResults:   { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true },
);

brandAdRunSchema.index({ runId: 1 }, { unique: true });
brandAdRunSchema.index({ url: 1, createdAt: -1 });
brandAdRunSchema.index({ runStatus: 1 });

export const BrandAdRun = model<BrandAdRunDocument>('BrandAdRun', brandAdRunSchema);
