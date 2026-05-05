/**
 * Entry point for the brand-ads pipeline.
 *
 * Flow:
 *   1. Connect to MongoDB
 *   2. Find or create a BrandAdRun checkpoint document (deterministic runId per URL per day)
 *   3. Analyze brand — skip if already done (load from DB)
 *   4. Build ad concepts — skip if already done (load from DB)
 *   5. Generate images — per-ad resume (skips slugs already in DB with a URL)
 *   6. Set status to AWAITING_REVIEW and print review instructions
 *
 * Meta posting is triggered separately via:
 *   POST /api/brand-ads/runs/:runId/approve   { approvedSlugs: [...] }
 *
 * Edit config.ts to change the target URL, numAds, and adStyle.
 * Run: npm run brand-ads
 */

import 'dotenv/config';
import path from 'path';
import fs from 'fs';
import mongoose from 'mongoose';
import { CAMPAIGN_CONFIG } from './config';
import { config } from '../../config/index';
import { analyzeBrand } from './analyze';
import { buildAdConcepts } from './prompt-builder';
import { generateAds } from './generator';
import { postAdsToMeta } from './meta-poster';
import { runRepository } from './run-repository';
import type { BrandAnalysis } from './analyze';
import type { AdConcept } from './prompt-builder';
import type { GenerationResult } from './generator';

// Deterministic run ID — same URL on the same calendar day hits the same document.
// Re-running after a crash on the same day resumes from the checkpoint.
function makeRunId(url: string, mock: boolean): string {
  const hostname = new URL(url).hostname.replace(/\W+/g, '-');
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return mock ? `mock-${hostname}-${date}` : `${hostname}-${date}`;
}

// Builds fake concepts + results from mock links so the approve API has everything it needs
function buildMockData(
  url: string,
  mockLinks: string[],
): { brand: BrandAnalysis; concepts: AdConcept[]; results: GenerationResult[] } {
  const hostname = new URL(url).hostname;

  const brand: BrandAnalysis = {
    name: hostname,
    founderOrSubtitle: null,
    tagline: 'Mock run — no AI calls made',
    primaryColor: '#1B4332',
    productDescription: 'Mock brand for Meta posting tests.',
    topUSPs: ['Mock USP 1', 'Mock USP 2'],
    ctaVerb: 'Start',
    productCategory: 'Mock category',
    adAngles: [],
    screenshotUrls: [],
  };

  const concepts: AdConcept[] = mockLinks.map((_url, i) => ({
    slug: `mock-${String(i + 1).padStart(2, '0')}`,
    badge: `FOR TEST AUDIENCE ${i + 1}`,
    imageType: 'outcome',
    headline: `Mock headline ${i + 1} / for testing purposes.`,
    italicWord: 'testing',
    cta: 'Start Now →',
    imagePrompt: '',
    adText: '',
  }));

  const results: GenerationResult[] = mockLinks.map((imageUrl, i) => ({
    slug: `mock-${String(i + 1).padStart(2, '0')}`,
    success: true,
    url: imageUrl,
    usedEdit: false,
  }));

  return { brand, concepts, results };
}

async function main() {
  const { url, numAds, adStyle, mockGeneration, mockLinks } = CAMPAIGN_CONFIG;

  const outputsRoot = path.resolve(__dirname, 'outputs');
  const analysisDir = path.join(outputsRoot, 'analysis');
  const resultsDir = path.join(outputsRoot, 'results');

  fs.mkdirSync(analysisDir, { recursive: true });
  fs.mkdirSync(resultsDir, { recursive: true });

  console.log('\n══════════════════════════════════════════');
  console.log('  Brand Ads Pipeline');
  console.log('══════════════════════════════════════════');
  console.log(`  URL    : ${url}`);
  console.log(`  Ads    : ${mockGeneration ? `${mockLinks.length} (MOCK)` : numAds}`);
  console.log(`  Output : ${outputsRoot}`);
  if (mockGeneration) console.log('  MODE   : MOCK — skipping all AI calls');
  console.log('══════════════════════════════════════════\n');

  await mongoose.connect(config.mongoUri);
  console.log('[RUN] MongoDB connected\n');

  const runId = makeRunId(url, mockGeneration);
  const doc = await runRepository.findOrCreate(runId, url, mockGeneration ? mockLinks.length : numAds, adStyle);

  console.log(`[RUN] runId    : ${runId}`);
  console.log(`[RUN] status   : ${doc.runStatus}`);
  console.log(`[RUN] images   : ${doc.imageResults.length} already in DB\n`);

  // ── Mock mode: skip all AI steps, use hardcoded links ────────────────────
  if (mockGeneration) {
    const { brand, concepts, results } = buildMockData(url, mockLinks);

    // Only populate if not already done (idempotent on same-day re-run)
    if (doc.steps.generate.status !== 'DONE') {
      await runRepository.startStep(runId, 'analyze');
      await runRepository.completeStep(runId, 'analyze', { brandAnalysis: brand });
      await runRepository.startStep(runId, 'build');
      await runRepository.completeStep(runId, 'build', { adConcepts: concepts });
      await runRepository.startStep(runId, 'generate');
      for (const r of results) await runRepository.saveImageResult(runId, r);
      await runRepository.completeStep(runId, 'generate', {});
    }

    console.log(`[MOCK] Saved ${mockLinks.length} mock images to MongoDB`);
    mockLinks.forEach((link, i) => console.log(`  [${i + 1}] ${link}`));

    // Auto-approve all mock images and post straight to Meta — no human review needed
    const allSlugs = results.map((r) => r.slug);
    await runRepository.approveImages(runId, allSlugs);
    await runRepository.setStatus(runId, 'POSTING');
    await runRepository.startStep(runId, 'post');

    console.log('\n[MOCK] Auto-approving all images → posting to Meta...');

    const imageUrls = new Map(results.map((r) => [r.slug, r.url!]));
    const { destinationUrl, metaAdStatus, metaDailyBudgetUsd } = CAMPAIGN_CONFIG;

    const metaResults = await postAdsToMeta(concepts, imageUrls, {
      destinationUrl,
      adStatus: metaAdStatus,
      dailyBudgetCents: metaDailyBudgetUsd * 100,
    });

    const metaOk = metaResults.filter((r) => r.success);
    const metaFail = metaResults.filter((r) => !r.success);
    const finalStatus = metaFail.length === 0 ? 'DONE' : 'PARTIAL';

    await runRepository.completeStep(runId, 'post', { metaResults });
    await runRepository.setStatus(runId, finalStatus);

    console.log('\n══════════════════════════════════════════');
    console.log('  Mock Run Complete');
    console.log('══════════════════════════════════════════');
    console.log(`  ✓ Meta Ads : ${metaOk.length}/${metaResults.length} (status: ${metaAdStatus})`);
    metaOk.forEach((r) => console.log(`    ${r.slug} → adId: ${r.adId}`));
    if (metaFail.length > 0) {
      console.log('  ✗ Failed:');
      metaFail.forEach((r) => console.log(`    - ${r.slug}: ${r.error}`));
    }
    console.log('══════════════════════════════════════════\n');

    await mongoose.disconnect();
    return;
  }

  // ── Step 1: Analyze brand ─────────────────────────────────────────────────
  console.log('── Step 1: Analyze Brand ──────────────────');
  let brand: BrandAnalysis;

  if (doc.steps.analyze.status === 'DONE' && doc.brandAnalysis) {
    console.log('  [SKIP] Already done — loading from DB\n');
    brand = doc.brandAnalysis as BrandAnalysis;
  } else {
    await runRepository.startStep(runId, 'analyze');
    await runRepository.setStatus(runId, 'ANALYZING');
    try {
      brand = await analyzeBrand(url, numAds);
      await runRepository.completeStep(runId, 'analyze', { brandAnalysis: brand });
      fs.writeFileSync(path.join(analysisDir, 'brand-analysis.json'), JSON.stringify(brand, null, 2));
      console.log(`\n  Saved → outputs/analysis/brand-analysis.json`);
      console.log(`  Screenshots captured: ${brand.screenshotUrls.length}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await runRepository.failStep(runId, 'analyze', message);
      await runRepository.setStatus(runId, 'FAILED');
      throw err;
    }
  }

  // ── Step 2: Build ad concepts ─────────────────────────────────────────────
  console.log('\n── Step 2: Build Ad Concepts ──────────────');
  let concepts: AdConcept[];

  if (doc.steps.build.status === 'DONE' && doc.adConcepts) {
    console.log('  [SKIP] Already done — loading from DB\n');
    concepts = doc.adConcepts as AdConcept[];
  } else {
    await runRepository.startStep(runId, 'build');
    await runRepository.setStatus(runId, 'BUILDING');
    try {
      concepts = await buildAdConcepts(brand, adStyle);
      await runRepository.completeStep(runId, 'build', { adConcepts: concepts });
      fs.writeFileSync(path.join(analysisDir, 'ad-concepts.json'), JSON.stringify(concepts, null, 2));
      console.log(`\n  Saved → outputs/analysis/ad-concepts.json`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await runRepository.failStep(runId, 'build', message);
      await runRepository.setStatus(runId, 'FAILED');
      throw err;
    }
  }

  // ── Step 3: Generate images ───────────────────────────────────────────────
  console.log('\n── Step 3: Generate Images ────────────────');
  let results: GenerationResult[];

  if (doc.steps.generate.status === 'DONE') {
    console.log('  [SKIP] Already done — loading from DB\n');
    results = doc.imageResults.map((r) => ({
      slug: r.slug,
      success: !!r.url,
      url: r.url,
      error: r.error,
      usedEdit: r.usedEdit,
    }));
  } else {
    await runRepository.startStep(runId, 'generate');
    await runRepository.setStatus(runId, 'GENERATING');

    // Per-ad resume: only generate slugs not yet in DB with a URL
    const completedSlugs = await runRepository.getCompletedSlugs(runId);
    const toGenerate = concepts.filter((c) => !completedSlugs.has(c.slug));

    if (completedSlugs.size > 0) {
      console.log(`  [RESUME] ${completedSlugs.size} already done, ${toGenerate.length} remaining\n`);
    }

    let newResults: GenerationResult[] = [];
    try {
      newResults = await generateAds(toGenerate, brand.screenshotUrls, {
        onResult: (r) => runRepository.saveImageResult(runId, r),
      });
      await runRepository.completeStep(runId, 'generate', {});
    } catch (err) {
      // generateAds catches per-ad errors internally — this catches unexpected failures
      const message = err instanceof Error ? err.message : String(err);
      await runRepository.failStep(runId, 'generate', message);
      await runRepository.setStatus(runId, 'FAILED');
      throw err;
    }

    // Merge previously completed results with new ones
    const prevResults: GenerationResult[] = doc.imageResults
      .filter((r) => completedSlugs.has(r.slug))
      .map((r) => ({ slug: r.slug, success: !!r.url, url: r.url, error: r.error, usedEdit: r.usedEdit }));

    results = [...prevResults, ...newResults];
  }

  // ── Summary ───────────────────────────────────────────────────────────────
  const succeeded = results.filter((r) => r.success);
  const failed = results.filter((r) => !r.success);
  const editMode = results.filter((r) => r.usedEdit).length;

  console.log('\n══════════════════════════════════════════');
  console.log('  Images Generated');
  console.log('══════════════════════════════════════════');
  console.log(`  ✓ Generated : ${succeeded.length}/${results.length} (edit mode: ${editMode})`);
  succeeded.forEach((r) => console.log(`    ${r.slug}\n    → ${r.url}\n`));
  if (failed.length > 0) {
    console.log(`  ✗ Failed:`);
    failed.forEach((r) => console.log(`    - ${r.slug}: ${r.error}`));
  }

  // ── Write output JSON ─────────────────────────────────────────────────────
  const conceptMap = new Map(concepts.map((c) => [c.slug, c]));
  const outputData = {
    runId,
    url,
    generatedAt: new Date().toISOString(),
    total: succeeded.length,
    ads: succeeded.map((r) => ({
      slug: r.slug,
      url: r.url,
      adText: conceptMap.get(r.slug)?.adText || conceptMap.get(r.slug)?.headline || '',
    })),
  };
  const infoPath = path.join(resultsDir, `${runId}.json`);
  fs.writeFileSync(infoPath, JSON.stringify(outputData, null, 2));
  console.log(`\n  Saved → outputs/results/${runId}.json`);

  // ── Set AWAITING_REVIEW ───────────────────────────────────────────────────
  await runRepository.setStatus(runId, 'AWAITING_REVIEW');

  console.log('\n══════════════════════════════════════════');
  console.log('  Ready for Review');
  console.log('══════════════════════════════════════════');
  console.log(`  runId  : ${runId}`);
  console.log(`  GET    : /api/brand-ads/runs/${runId}`);
  console.log(`  APPROVE: POST /api/brand-ads/runs/${runId}/approve`);
  console.log(`           body: { "approvedSlugs": ["slug-1", "slug-2", ...] }`);
  console.log('══════════════════════════════════════════\n');

  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error('\n[FATAL]', err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
