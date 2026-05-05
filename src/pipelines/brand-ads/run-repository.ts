import { BrandAdRun, type BrandAdRunDocument, type RunStatus } from '../../models/BrandAdRun';
import type { BrandAnalysis } from './analyze';
import type { AdConcept } from './prompt-builder';
import type { GenerationResult } from './generator';
import type { MetaPostResult } from './meta-poster';

type Step = 'analyze' | 'build' | 'generate' | 'post';

interface CompleteStepPayload {
  brandAnalysis?: BrandAnalysis;
  adConcepts?: AdConcept[];
  metaResults?: MetaPostResult[];
}

class RunRepository {
  async findOrCreate(
    runId: string,
    url: string,
    numAds: number,
    adStyle: string,
  ): Promise<BrandAdRunDocument> {
    const doc = await BrandAdRun.findOneAndUpdate(
      { runId },
      {
        $setOnInsert: {
          runId,
          url,
          numAds,
          adStyle,
          runStatus: 'PENDING',
          steps: {
            analyze:  { status: 'PENDING' },
            build:    { status: 'PENDING' },
            generate: { status: 'PENDING' },
            post:     { status: 'PENDING' },
          },
          brandAnalysis: null,
          adConcepts: null,
          imageResults: [],
          metaResults: null,
        },
      },
      { upsert: true, new: true },
    );
    return doc!;
  }

  async startStep(runId: string, step: Step): Promise<void> {
    await BrandAdRun.updateOne(
      { runId },
      { $set: { [`steps.${step}.status`]: 'IN_PROGRESS', [`steps.${step}.startedAt`]: new Date() } },
    );
  }

  async completeStep(runId: string, step: Step, payload: CompleteStepPayload): Promise<void> {
    const update: Record<string, unknown> = {
      [`steps.${step}.status`]: 'DONE',
      [`steps.${step}.completedAt`]: new Date(),
    };
    if (payload.brandAnalysis !== undefined) update['brandAnalysis'] = payload.brandAnalysis;
    if (payload.adConcepts !== undefined) update['adConcepts'] = payload.adConcepts;
    if (payload.metaResults !== undefined) update['metaResults'] = payload.metaResults;
    await BrandAdRun.updateOne({ runId }, { $set: update });
  }

  async failStep(runId: string, step: Step, error: string): Promise<void> {
    await BrandAdRun.updateOne(
      { runId },
      {
        $set: {
          [`steps.${step}.status`]: 'FAILED',
          [`steps.${step}.completedAt`]: new Date(),
          [`steps.${step}.error`]: error,
        },
      },
    );
  }

  // Idempotent: $ne guard prevents duplicate entries for the same slug
  async saveImageResult(runId: string, result: GenerationResult): Promise<void> {
    await BrandAdRun.updateOne(
      { runId, 'imageResults.slug': { $ne: result.slug } },
      {
        $push: {
          imageResults: {
            slug: result.slug,
            url: result.url,
            error: result.error,
            usedEdit: result.usedEdit,
            approved: false,
          },
        },
      },
    );
  }

  async getCompletedSlugs(runId: string): Promise<Set<string>> {
    const doc = await BrandAdRun.findOne({ runId }, { imageResults: 1 }).lean();
    const slugs = new Set<string>();
    for (const r of doc?.imageResults ?? []) {
      if (r.url) slugs.add(r.slug);
    }
    return slugs;
  }

  async setStatus(runId: string, status: RunStatus): Promise<void> {
    await BrandAdRun.updateOne({ runId }, { $set: { runStatus: status } });
  }

  // Sets approved=true on every slug in the list
  async approveImages(runId: string, slugs: string[]): Promise<void> {
    await BrandAdRun.updateOne(
      { runId },
      { $set: { 'imageResults.$[elem].approved': true } },
      { arrayFilters: [{ 'elem.slug': { $in: slugs } }] },
    );
  }

  // Returns only image results that are approved and have a URL
  async getApprovedImages(
    runId: string,
  ): Promise<Array<{ slug: string; url: string; usedEdit: boolean }>> {
    const doc = await BrandAdRun.findOne({ runId }, { imageResults: 1 }).lean();
    return (doc?.imageResults ?? [])
      .filter((r) => r.approved && r.url)
      .map((r) => ({ slug: r.slug, url: r.url as string, usedEdit: r.usedEdit }));
  }

  async findByRunId(runId: string): Promise<BrandAdRunDocument | null> {
    return BrandAdRun.findOne({ runId });
  }
}

export const runRepository = new RunRepository();
