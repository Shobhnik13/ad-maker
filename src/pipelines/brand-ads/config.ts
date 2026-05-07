/**
 * ─── CAMPAIGN CONFIG ──────────────────────────────────────────────────────────
 *
 * TO RUN FOR A NEW WEBSITE — edit only this file:
 *   1. url      — the site to analyse and generate ads for
 *   2. numAds   — how many ad angles to discover (1-20)
 *   3. adStyle  — paste a new aesthetic description to change the visual style
 *
 * To change the GPT instructions (analysis logic, headline style, image layout):
 *   → edit src/pipelines/brand-ads/prompts.ts
 *
 * Meta posting config (destinationUrl, metaAdStatus, metaDailyBudgetUsd) is used
 * by the approve API at POST /api/brand-ads/runs/:runId/approve — not by the CLI.
 *
 * Run: npm run brand-ads
 */

export const CAMPAIGN_CONFIG = {
  // ── Website ─────────────────────────────────────────────────────────────────
  url: 'https://moneyprinterhq.com',

  // How many ads to generate (pipeline discovers this many industry angles)
  numAds: 10,

  // ── Meta posting ─────────────────────────────────────────────────────────────
  // Used by POST /api/brand-ads/runs/:runId/approve when you approve images.
  // Each approved image becomes one Campaign → Ad Set → Creative → Ad.

  // Where the ad clicks go (your landing page)
  destinationUrl: 'https://moneyprinterhq.com',

  // 'PAUSED' = created but not live (safe for testing). 'ACTIVE' = goes live immediately.
  metaAdStatus: 'PAUSED' as 'PAUSED' | 'ACTIVE',

  // Daily budget per ad in the smallest currency unit.
  // India minimum is ₹238.26 = 23826 paise. Set to 25000 (₹250) to be safe.
  metaDailyBudgetUsd: 1000, // $10 USD = 1000 cents

  // ── Mock mode ─────────────────────────────────────────────────────────────────
  // Set mockGeneration: true to skip all AI steps (scraping, GPT-4o, image generation).
  // The pipeline will use mockLinks below as the "generated" images and go straight
  // to AWAITING_REVIEW so you can test the Meta posting flow without any API calls.
  mockGeneration: false,

  // Public image URLs used when mockGeneration is true.
  // Must be publicly accessible so Meta can download them.
  // Add as many as you want — each becomes one reviewable ad.
  mockLinks: [
    'https://images.unsplash.com/photo-1506744038136-46273834b3fb?w=1024&h=1536&fit=crop',
    'https://images.unsplash.com/photo-1500534314209-a25ddb2bd429?w=1024&h=1536&fit=crop',
    'https://images.unsplash.com/photo-1519681393784-d120267933ba?w=1024&h=1536&fit=crop',
  ],

  // ── Visual style ──────────────────────────────────────────────────────────────
  // Describes the overall aesthetic sent to gpt-image-2 for every ad.
  // Reference: cream background, top logo, industry badge pill, large serif headline, green CTA.
  adStyle: `
    Portrait ad card (9:16). Warm parchment background (#E8DDCA) — rich ivory with golden undertone, like aged cream paper. Flat, no gradients.
    Top center: small brand wordmark, founder subtitle below in lighter weight.
    Center: compact sage green pill badge with dark green uppercase text.
    Large heavy editorial serif headline (dark charcoal #1A1A1A), one word italic, fills canvas width, line-height 1.05.
    Bottom: dark forest green (#1B4332) rounded button, white CTA text.
    Faint dollar-bill watermark in lower 35% at 5% opacity.
    Monocle-magazine editorial aesthetic. Maximum whitespace. No people. No gradients.
  `.trim(),
};
