/**
 * Posts generated ad images to Meta (Facebook/Instagram) via the Marketing API.
 *
 * Each concept gets its own Campaign → Ad Set → Creative → Ad, each with $10 daily budget.
 * 10 images = 10 independent ads, each spending up to $10/day.
 *
 * Flow per ad:
 *   1. Download image from storage URL
 *   2. Upload to Meta adimages endpoint → get image_hash
 *   3. Create Campaign (OUTCOME_TRAFFIC)
 *   4. Create Ad Set ($10 daily budget, broad US targeting)
 *   5. Create Ad Creative (image + headline + CTA)
 *   6. Create Ad (PAUSED by default — set META_AD_STATUS=ACTIVE to auto-activate)
 *
 * Sandbox: set META_AD_ACCOUNT_ID to a sandbox ad account in Business Manager.
 * Sandbox ads never deliver and incur no spend.
 */

import { config } from '../../config/index';
import type { AdConcept } from './prompt-builder';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface MetaPostOptions {
  destinationUrl: string;
  adStatus?: 'PAUSED' | 'ACTIVE';
  dailyBudgetCents?: number; // default 1000 = $10
}

export interface MetaPostResult {
  slug: string;
  success: boolean;
  adId?: string;
  campaignId?: string;
  adSetId?: string;
  creativeId?: string;
  error?: string;
}

// ─── Graph API helper ─────────────────────────────────────────────────────────

const BASE = `https://graph.facebook.com/${config.meta.apiVersion}`;

async function graphPost(
  path: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const params = new URLSearchParams();
  params.append('access_token', config.meta.accessToken);
  for (const [k, v] of Object.entries(body)) {
    params.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  }

  const res = await fetch(`${BASE}/${path}`, { method: 'POST', body: params });
  const json = (await res.json()) as Record<string, unknown>;

  const apiErr = json['error'] as Record<string, unknown> | undefined;
  if (!res.ok || apiErr) {
    throw new Error(`Meta API [${path}]: ${JSON.stringify(apiErr ?? json)}`);
  }
  return json;
}

// ─── Image upload (base64 via urlencoded POST) ────────────────────────────────
// form-data npm package is incompatible with Node.js native fetch for multipart.
// Meta adimages API accepts base64 via `bytes` field in a regular urlencoded POST.

async function uploadImage(imageUrl: string): Promise<string> {
  const imgRes = await fetch(imageUrl);
  if (!imgRes.ok) throw new Error(`Failed to download image: ${imgRes.status}`);
  const buffer = Buffer.from(await imgRes.arrayBuffer());

  const json = await graphPost(`${config.meta.adAccountId}/adimages`, {
    bytes: buffer.toString('base64'),
  });

  // Response: { images: { <key>: { hash, url, ... } } }
  const images = json['images'] as Record<string, Record<string, unknown>> | undefined;
  const first = images ? Object.values(images)[0] : undefined;
  const hash = first?.['hash'] as string | undefined;
  if (!hash) throw new Error(`No image hash in response: ${JSON.stringify(json)}`);
  return hash;
}

// ─── Single ad: Campaign → Ad Set → Creative → Ad ─────────────────────────────

async function postOne(
  concept: AdConcept,
  imageUrl: string,
  opts: MetaPostOptions,
): Promise<MetaPostResult> {
  const { destinationUrl, adStatus = 'PAUSED', dailyBudgetCents = 1000 } = opts;

  try {
    const imageHash = await uploadImage(imageUrl);

    const campaign = await graphPost(`${config.meta.adAccountId}/campaigns`, {
      name: `Brand Ad — ${concept.badge} — ${concept.slug}`,
      objective: 'OUTCOME_TRAFFIC',
      status: adStatus,
      special_ad_categories: [],
      is_adset_budget_sharing_enabled: false,
    });
    const campaignId = campaign['id'] as string;

    const adSet = await graphPost(`${config.meta.adAccountId}/adsets`, {
      name: `Ad Set — ${concept.badge}`,
      campaign_id: campaignId,
      daily_budget: dailyBudgetCents,
      billing_event: 'IMPRESSIONS',
      optimization_goal: 'LINK_CLICKS',
      bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
      destination_type: 'WEBSITE',
      status: adStatus,
      targeting: {
        geo_locations: { countries: ['US'] },
        age_min: 22,
        age_max: 55,
        targeting_automation: { advantage_audience: 0 },
      },
      start_time: new Date(Date.now() + 60_000).toISOString(),
    });
    const adSetId = adSet['id'] as string;

    const creative = await graphPost(`${config.meta.adAccountId}/adcreatives`, {
      name: `Creative — ${concept.slug}`,
      object_story_spec: {
        page_id: config.meta.pageId,
        link_data: {
          image_hash: imageHash,
          link: destinationUrl,
          message: concept.adText || concept.headline,
          call_to_action: {
            type: 'LEARN_MORE',
            value: { link: destinationUrl },
          },
        },
      },
    });
    const creativeId = creative['id'] as string;

    const ad = await graphPost(`${config.meta.adAccountId}/ads`, {
      name: `Ad — ${concept.slug}`,
      adset_id: adSetId,
      creative: { creative_id: creativeId },
      status: adStatus,
    });
    const adId = ad['id'] as string;

    return { slug: concept.slug, success: true, adId, campaignId, adSetId, creativeId };
  } catch (err) {
    return {
      slug: concept.slug,
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// ─── Batch poster ─────────────────────────────────────────────────────────────

export async function postAdsToMeta(
  concepts: AdConcept[],
  imageUrls: Map<string, string>, // slug → storage URL
  opts: MetaPostOptions,
): Promise<MetaPostResult[]> {
  const { accessToken, adAccountId, pageId } = config.meta;

  if (!accessToken || !adAccountId || !pageId) {
    console.warn('[META] Missing META_ACCESS_TOKEN / META_AD_ACCOUNT_ID / META_PAGE_ID — skipping');
    return [];
  }

  const budget = (opts.dailyBudgetCents ?? 1000) / 100;
  console.log(`\n[META] Posting ${concepts.length} ads → ${concepts.length} campaigns × $${budget}/day each`);
  console.log(`[META] Status: ${opts.adStatus ?? 'PAUSED'} | Destination: ${opts.destinationUrl}`);
  console.log(`[META] Account: ${adAccountId} | Page: ${pageId}\n`);

  const results: MetaPostResult[] = [];

  for (let i = 0; i < concepts.length; i++) {
    const concept = concepts[i]!;
    const url = imageUrls.get(concept.slug);

    if (!url) {
      console.log(`  [${i + 1}/${concepts.length}] ${concept.slug} — skipped (no image URL)`);
      results.push({ slug: concept.slug, success: false, error: 'No image URL — generation failed' });
      continue;
    }

    process.stdout.write(`  [${i + 1}/${concepts.length}] Posting ${concept.slug}... `);
    const result = await postOne(concept, url, opts);

    if (result.success) {
      console.log(`✓ adId=${result.adId} campaignId=${result.campaignId}`);
      console.log(`    slug    : ${concept.slug}`);
      console.log(`    url     : ${url}`);
      console.log(`    adText  : ${concept.adText || concept.headline}`);
    } else {
      console.log(`✗ ${result.error}`);
    }
    results.push(result);

    // 500ms between posts to respect Meta rate limits
    if (i < concepts.length - 1) await new Promise((r) => setTimeout(r, 500));
  }

  return results;
}
