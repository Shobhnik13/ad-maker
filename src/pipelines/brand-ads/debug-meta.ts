/**
 * Prints all Meta account info tied to your env keys.
 * Use this to verify tokens, find IDs, and inspect existing campaigns/ads.
 *
 * Run: npm run debug-meta
 */

import 'dotenv/config';
import { config } from '../../config/index';

const BASE = `https://graph.facebook.com/${config.meta.apiVersion}`;
const TOKEN = config.meta.accessToken;
const AD_ACCOUNT = config.meta.adAccountId;

async function get(path: string, params: Record<string, string> = {}): Promise<Record<string, unknown>> {
  const qs = new URLSearchParams({ access_token: TOKEN, ...params });
  const res = await fetch(`${BASE}/${path}?${qs}`);
  const json = await res.json() as Record<string, unknown>;
  if (json['error']) {
    const err = json['error'] as Record<string, unknown>;
    console.error(`  [API ERROR] ${err['message']} (code: ${err['code']}, type: ${err['type']})`);
  }
  return json;
}

function section(title: string) {
  console.log(`\n${'═'.repeat(50)}`);
  console.log(`  ${title}`);
  console.log('═'.repeat(50));
}

function row(label: string, value: unknown) {
  console.log(`  ${label.padEnd(22)}: ${value ?? '—'}`);
}

async function main() {
  if (!TOKEN) {
    console.error('[ERROR] META_ACCESS_TOKEN is not set in .env');
    process.exit(1);
  }

  // ── 1. Token info ───────────────────────────────────────────────────────────
  section('Token Info');
  const token = await get('me', { fields: 'id,name,email' });
  const debug = await get('debug_token', { input_token: TOKEN, access_token: TOKEN });
  const dbg = (debug['data'] as Record<string, unknown>) ?? {};

  row('User ID', token['id']);
  row('Name', token['name']);
  row('Email', token['email']);
  row('App ID', dbg['app_id']);
  row('Token type', dbg['type']);
  row('Valid', String(dbg['is_valid']));
  row('Expires', dbg['expires_at'] ? new Date(Number(dbg['expires_at']) * 1000).toISOString() : 'never');
  const scopes = (dbg['scopes'] as string[]) ?? [];
  console.log(`  ${'Scopes'.padEnd(22)}: ${scopes.join(', ')}`);

  // ── 2. Ad Accounts ──────────────────────────────────────────────────────────
  section('Ad Accounts');
  const accounts = await get('me/adaccounts', {
    fields: 'id,name,currency,account_status,spend_cap,amount_spent,balance',
  });
  const accountList = (accounts['data'] as Record<string, unknown>[]) ?? [];
  if (accountList.length === 0) {
    console.log('  No ad accounts found.');
  } else {
    for (const acc of accountList) {
      console.log(`\n  ▸ ${acc['name']} (${acc['id']})`);
      row('  Currency', acc['currency']);
      row('  Status', accountStatus(acc['account_status'] as number));
      row('  Spent', acc['amount_spent'] ? `${acc['currency']} ${Number(acc['amount_spent']) / 100}` : '0');
      row('  Configured ID', AD_ACCOUNT || '(not set in .env)');
      row('  Match', acc['id'] === AD_ACCOUNT ? '✓ yes' : '✗ no');
    }
  }

  // ── 3. Pages (personal profile) ────────────────────────────────────────────
  section('Facebook Pages (personal profile)');
  const pages = await get('me/accounts', { fields: 'id,name,category,fan_count,tasks' });
  const pageList = (pages['data'] as Record<string, unknown>[]) ?? [];
  if (pageList.length === 0) {
    console.log('  No pages found.');
  } else {
    for (const page of pageList) {
      console.log(`\n  ▸ ${page['name']} (${page['id']})`);
      row('  Category', page['category']);
      row('  Fans', page['fan_count']);
      row('  Configured ID', config.meta.pageId || '(not set in .env)');
      row('  Match', page['id'] === config.meta.pageId ? '✓ yes' : '✗ no');
    }
  }

  // ── 3b. Pages via Business Manager ─────────────────────────────────────────
  // Pages created inside Business Manager don't appear under me/accounts.
  // They're accessible via the ad account's owned/client pages instead.
  section('Facebook Pages (via Business Manager ad account)');
  if (AD_ACCOUNT) {
    const bmPages = await get(`${AD_ACCOUNT}/promote_pages`, { fields: 'id,name,category,fan_count' });
    const bmPageList = (bmPages['data'] as Record<string, unknown>[]) ?? [];
    if (bmPageList.length === 0) {
      console.log('  No Business Manager pages found for this ad account.');
      console.log('  NOTE: Page may be owned by a different BM — check business.facebook.com');
    } else {
      for (const page of bmPageList) {
        console.log(`\n  ▸ ${page['name']} (${page['id']})`);
        row('  Category', page['category']);
        row('  Fans', page['fan_count']);
        row('  Configured ID', config.meta.pageId || '(not set in .env)');
        row('  Match', page['id'] === config.meta.pageId ? '✓ yes' : '✗ no');
      }
    }

    // Also try direct page lookup for the configured page ID
    if (config.meta.pageId) {
      console.log(`\n  Direct lookup for configured page ${config.meta.pageId}:`);
      const directPage = await get(config.meta.pageId, { fields: 'id,name,category,fan_count,tasks' });
      if (directPage['id']) {
        row('  Found', `${directPage['name']} (${directPage['id']})`);
        row('  Category', directPage['category']);
        row('  Fans', directPage['fan_count']);
        const tasks = (directPage['tasks'] as string[]) ?? [];
        row('  Your tasks', tasks.join(', ') || 'none — you may not have access');
      } else {
        console.log('  ✗ Page not accessible with this token — token may lack page permissions');
        console.log('    → Go to business.facebook.com → Pages → check your role on this page');
      }
    }
  } else {
    console.log('  [SKIP] META_AD_ACCOUNT_ID not set');
  }

  // ── 4. Campaigns (in configured ad account) ─────────────────────────────────
  if (AD_ACCOUNT) {
    section(`Campaigns  (${AD_ACCOUNT})`);
    const campaigns = await get(`${AD_ACCOUNT}/campaigns`, {
      fields: 'id,name,status,objective,daily_budget,created_time',
      limit: '10',
    });
    const campaignList = (campaigns['data'] as Record<string, unknown>[]) ?? [];
    if (campaignList.length === 0) {
      console.log('  No campaigns found.');
    } else {
      for (const c of campaignList) {
        console.log(`\n  ▸ ${c['name']}`);
        row('  ID', c['id']);
        row('  Status', c['status']);
        row('  Objective', c['objective']);
        row('  Created', c['created_time']);
      }
    }

    // ── 5. Recent Ads ─────────────────────────────────────────────────────────
    section(`Recent Ads  (${AD_ACCOUNT})`);
    const ads = await get(`${AD_ACCOUNT}/ads`, {
      fields: 'id,name,status,adset_id,created_time',
      limit: '10',
    });
    const adList = (ads['data'] as Record<string, unknown>[]) ?? [];
    if (adList.length === 0) {
      console.log('  No ads found.');
    } else {
      for (const ad of adList) {
        console.log(`\n  ▸ ${ad['name']}`);
        row('  ID', ad['id']);
        row('  Status', ad['status']);
        row('  Ad Set ID', ad['adset_id']);
        row('  Created', ad['created_time']);
      }
    }
  } else {
    console.log('\n  [SKIP] META_AD_ACCOUNT_ID not set — skipping campaigns and ads');
  }

  console.log('\n');
}

function accountStatus(code: number): string {
  const map: Record<number, string> = {
    1: 'ACTIVE',
    2: 'DISABLED',
    3: 'UNSETTLED',
    7: 'PENDING_RISK_REVIEW',
    8: 'PENDING_SETTLEMENT',
    9: 'IN_GRACE_PERIOD',
    100: 'PENDING_CLOSURE',
    101: 'CLOSED',
    201: 'ANY_ACTIVE',
    202: 'ANY_CLOSED',
  };
  return map[code] ?? String(code);
}

main().catch((err) => {
  console.error('[FATAL]', err);
  process.exit(1);
});
