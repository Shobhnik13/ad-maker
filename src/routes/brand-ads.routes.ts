import { Router, type Request, type Response } from 'express';
import { BrandAdRun } from '../models/BrandAdRun';
import { runRepository } from '../pipelines/brand-ads/run-repository';
import { postAdsToMeta } from '../pipelines/brand-ads/meta-poster';
import { CAMPAIGN_CONFIG } from '../pipelines/brand-ads/config';
import type { AdConcept } from '../pipelines/brand-ads/prompt-builder';

const router = Router();

// GET /api/brand-ads/runs
// List all runs — newest first
router.get('/runs', async (_req: Request, res: Response) => {
  try {
    const runs = await BrandAdRun.find({})
      .sort({ createdAt: -1 })
      .select('runId url numAds runStatus createdAt imageResults')
      .lean();

    const data = runs.map((r) => ({
      runId: r.runId,
      url: r.url,
      numAds: r.numAds,
      runStatus: r.runStatus,
      createdAt: r.createdAt,
      imageCount: r.imageResults.length,
      successCount: r.imageResults.filter((i) => i.url).length,
      approvedCount: r.imageResults.filter((i) => i.approved).length,
    }));

    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, error: String(err) });
  }
});

// GET /api/brand-ads/runs/:runId
// Full run details including image URLs — used by review UI
router.get('/runs/:runId', async (req: Request, res: Response) => {
  try {
    const doc = await BrandAdRun.findOne({ runId: req.params['runId'] }).lean();
    if (!doc) {
      res.status(404).json({ success: false, error: 'Run not found' });
      return;
    }

    res.json({
      success: true,
      data: {
        runId: doc.runId,
        url: doc.url,
        numAds: doc.numAds,
        runStatus: doc.runStatus,
        steps: doc.steps,
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt,
        imageResults: doc.imageResults.map((r) => ({
          slug: r.slug,
          url: r.url ?? null,
          error: r.error ?? null,
          usedEdit: r.usedEdit,
          approved: r.approved,
        })),
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, error: String(err) });
  }
});

// POST /api/brand-ads/runs/:runId/approve
// body: { approvedSlugs: string[] }
// Marks slugs as approved, then posts them to Meta
router.post('/runs/:runId/approve', async (req: Request, res: Response) => {
  const { runId } = req.params as { runId: string };
  const { approvedSlugs } = req.body as { approvedSlugs?: string[] };

  if (!Array.isArray(approvedSlugs) || approvedSlugs.length === 0) {
    res.status(400).json({ success: false, error: 'approvedSlugs must be a non-empty array' });
    return;
  }

  try {
    const doc = await runRepository.findByRunId(runId);
    if (!doc) {
      res.status(404).json({ success: false, error: 'Run not found' });
      return;
    }

    if (doc.runStatus !== 'AWAITING_REVIEW' && doc.runStatus !== 'PARTIAL') {
      res.status(409).json({
        success: false,
        error: `Run is in status "${doc.runStatus}" — can only approve from AWAITING_REVIEW or PARTIAL`,
      });
      return;
    }

    // Mark selected images as approved in DB
    await runRepository.approveImages(runId, approvedSlugs);
    await runRepository.setStatus(runId, 'POSTING');
    await runRepository.startStep(runId, 'post');

    // Build slug → URL map for approved images
    const approvedImages = await runRepository.getApprovedImages(runId);
    const imageUrls = new Map(approvedImages.map((r) => [r.slug, r.url]));

    // Load ad concepts from DB to get headline + CTA per slug
    const concepts = (doc.adConcepts ?? []) as AdConcept[];
    const toPost = concepts.filter((c) => imageUrls.has(c.slug));

    const { destinationUrl, metaAdStatus, metaDailyBudgetUsd } = CAMPAIGN_CONFIG;

    const metaResults = await postAdsToMeta(toPost, imageUrls, {
      destinationUrl,
      adStatus: metaAdStatus,
      dailyBudgetCents: metaDailyBudgetUsd * 100,
    });

    const posted = metaResults.filter((r) => r.success);
    const failed = metaResults.filter((r) => !r.success);
    const finalStatus = failed.length === 0 ? 'DONE' : 'PARTIAL';

    await runRepository.completeStep(runId, 'post', { metaResults });
    await runRepository.setStatus(runId, finalStatus);

    res.json({
      success: true,
      data: {
        runId,
        status: finalStatus,
        posted: posted.length,
        failed: failed.length,
        results: metaResults,
      },
    });
  } catch (err) {
    await runRepository.failStep(runId, 'post', String(err)).catch(() => {});
    await runRepository.setStatus(runId, 'FAILED').catch(() => {});
    res.status(500).json({ success: false, error: String(err) });
  }
});

export default router;
