/**
 * One-off script to post selected ads from a results JSON directly to Meta.
 * Run: npx ts-node src/pipelines/brand-ads/post-selected.ts
 */

import 'dotenv/config';
import { config } from '../../config/index';

const DESTINATION_URL = 'https://moneyprinterhq.com';
const AD_STATUS = 'ACTIVE';
const DAILY_BUDGET_CENTS = 1000; // $10/day

const ADS = [
  {
    slug: '13-educational-technology-provi-feature_highlight',
    url: 'https://pub-9020129088b549d386eb91d0f7a40d5e.r2.dev/brand-ads/13-educational-technology-provi-feature_highlight.png',
    adText: 'Spot school districts ready to invest in tech. Shorten your sales cycle with precise targeting. Learn more now.',
  },
  {
    slug: '17-retail-tech-companies-outcome',
    url: 'https://pub-9020129088b549d386eb91d0f7a40d5e.r2.dev/brand-ads/17-retail-tech-companies-outcome.png',
    adText: 'Retailers are amplifying tech—are they noticing you? Automate your outreach effortlessly. Explore how it works!',
  },
  {
    slug: '20-construction-project-managem-social_proof',
    url: 'https://pub-9020129088b549d386eb91d0f7a40d5e.r2.dev/brand-ads/20-construction-project-managem-social_proof.png',
    adText: 'Struggling to keep up with new project bids? Automate your outreach and streamline project acquisition. Try for free.',
  },
];

const BASE = `https://graph.facebook.com/${config.meta.apiVersion}`;

async function graphPost(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const params = new URLSearchParams();
  params.append('access_token', config.meta.accessToken);
  for (const [k, v] of Object.entries(body)) {
    params.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  }
  const res = await fetch(`${BASE}/${path}`, { method: 'POST', body: params });
  const json = (await res.json()) as Record<string, unknown>;
  const apiErr = json['error'] as Record<string, unknown> | undefined;
  if (!res.ok || apiErr) throw new Error(`Meta API [${path}]: ${JSON.stringify(apiErr ?? json)}`);
  return json;
}

async function uploadImage(imageUrl: string): Promise<string> {
  const imgRes = await fetch(imageUrl);
  if (!imgRes.ok) throw new Error(`Failed to download image: ${imgRes.status}`);
  const buffer = Buffer.from(await imgRes.arrayBuffer());
  const json = await graphPost(`${config.meta.adAccountId}/adimages`, { bytes: buffer.toString('base64') });
  const images = json['images'] as Record<string, Record<string, unknown>> | undefined;
  const hash = images ? (Object.values(images)[0]?.['hash'] as string) : undefined;
  if (!hash) throw new Error(`No image hash: ${JSON.stringify(json)}`);
  return hash;
}

async function postAd(slug: string, imageUrl: string, adText: string): Promise<void> {
  console.log(`\n[POST] ${slug}`);

  const imageHash = await uploadImage(imageUrl);
  console.log(`  ✓ image uploaded: ${imageHash}`);

  const campaign = await graphPost(`${config.meta.adAccountId}/campaigns`, {
    name: `Brand Ad — ${slug}`,
    objective: 'OUTCOME_TRAFFIC',
    status: AD_STATUS,
    special_ad_categories: [],
    is_adset_budget_sharing_enabled: false,
  });
  console.log(`  ✓ campaign: ${campaign['id']}`);

  const adSet = await graphPost(`${config.meta.adAccountId}/adsets`, {
    name: `Ad Set — ${slug}`,
    campaign_id: campaign['id'],
    daily_budget: DAILY_BUDGET_CENTS,
    billing_event: 'IMPRESSIONS',
    optimization_goal: 'LINK_CLICKS',
    bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
    destination_type: 'WEBSITE',
    status: AD_STATUS,
    targeting: {
      geo_locations: { countries: ['US'] },
      age_min: 22,
      age_max: 55,
      targeting_automation: { advantage_audience: 0 },
    },
    start_time: new Date(Date.now() + 60_000).toISOString(),
  });
  console.log(`  ✓ ad set: ${adSet['id']}`);

  const creative = await graphPost(`${config.meta.adAccountId}/adcreatives`, {
    name: `Creative — ${slug}`,
    object_story_spec: {
      page_id: config.meta.pageId,
      link_data: {
        image_hash: imageHash,
        link: DESTINATION_URL,
        message: adText,
        call_to_action: { type: 'LEARN_MORE', value: { link: DESTINATION_URL } },
      },
    },
  });
  console.log(`  ✓ creative: ${creative['id']}`);

  const ad = await graphPost(`${config.meta.adAccountId}/ads`, {
    name: `Ad — ${slug}`,
    adset_id: adSet['id'],
    creative: { creative_id: creative['id'] },
    status: AD_STATUS,
  });
  console.log(`  ✓ ad: ${ad['id']}`);
}

async function main() {
  console.log(`Posting ${ADS.length} ads to Meta (status: ${AD_STATUS})...`);

  for (const ad of ADS) {
    try {
      await postAd(ad.slug, ad.url, ad.adText);
    } catch (err) {
      console.error(`  ✗ ${ad.slug}: ${err instanceof Error ? err.message : String(err)}`);
    }
    await new Promise((r) => setTimeout(r, 500));
  }

  console.log('\nDone.');
}

main().catch((err) => { console.error('[FATAL]', err); process.exit(1); });
