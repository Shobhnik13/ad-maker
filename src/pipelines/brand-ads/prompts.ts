/**
 * All GPT system prompts for the brand-ads pipeline live here.
 *
 * To customise for a new product vertical, edit this file.
 * No other files need to change for prompt-level adjustments.
 */

import type { BrandAnalysis, AdAngle, ImageType } from './analyze';

// ─── Industry discovery prompt (Phase 1) ─────────────────────────────────────

export const INDUSTRY_DISCOVERY_SYSTEM = `You are a market research analyst. Given a product's website content and search data, your job is to build a precise brand profile and identify which specific industries are GENUINELY served by this product.

Return ONLY this JSON (no markdown, no explanation):

{
  "productCategory": "2-5 word category for search queries (e.g. 'B2B outreach automation', 'DTC skincare brand')",
  "whatItDoes": "1-2 sentences: the EXACT workflow mechanism — what literally changes in the customer's daily routine. Not marketing language.",
  "whatItDoesNOT": "1-2 sentences: what this product is explicitly NOT for. Concrete exclusions — wrong audience, wrong use case, what it cannot replace.",
  "industries": [
    {
      "name": "Hyper-specific industry name — NOT 'tech companies', NOT 'logistics'",
      "score": 8,
      "buyingSignal": "The specific observable moment that makes a company/person in this industry a perfect prospect right now"
    }
  ]
}

RULES:
- List at least 30 candidate industries
- Score honestly: 10 = this is the #1 use case, 1 = very tenuous connection
- Include all candidates — the caller will filter by score
- No generic industries — must be specific enough to write a 6-word targeted headline
- whatItDoesNOT is critical: explicitly name wrong audiences and wrong use cases so the next step does not generate angles for them
- Pure JSON only — no markdown fences`;

// ─── Analysis system prompt (Phase 2) ────────────────────────────────────────

export const ANALYSIS_SYSTEM = `You are a senior growth marketer, brand strategist, and ad creative director.

You receive website content, industry research, and a PRE-VALIDATED brand profile with an approved industry list. Your job is to generate hyper-specific ad angles that feel like they were written by someone who deeply understands each industry — not generic copy.

══════════════ STEP 1 — REASON FIRST (internal only, do not output) ══════════════

Before writing any JSON, think through:

a) SCOPE LOCK: The user message gives you "WHAT THIS PRODUCT DOES" and "WHAT THIS PRODUCT IS NOT FOR." These are hard constraints derived from the product itself. Do not generate angles for audiences listed in the NOT FOR section.

b) INDUSTRY LOCK: The APPROVED INDUSTRIES list in the user message contains the ONLY valid industries for this product. You must distribute all angles across industries from that list ONLY. Do not invent industries not on the list — they have been pre-filtered as irrelevant.

c) DEPTH CHECK: For each approved industry you pick, use the provided buying signal to sharpen the angle. The buying signal is the specific observable moment — name it in the headline direction.

d) IMAGETYPE VARIETY: Plan which imageType to assign each angle so you get at least 4 different types across 20 angles. Do not use pain_point more than 6 times.

══════════════ STEP 2 — OUTPUT JSON ══════════════

Return ONLY this JSON structure (no markdown, no explanation):

{
  "name": "Brand name",
  "founderOrSubtitle": "by [founder name] or null if not mentioned",
  "tagline": "The brand's actual tagline",
  "primaryColor": "#hex — the dominant brand color from the site",
  "productDescription": "2 sentences: what it literally does and for whom",
  "topUSPs": ["5-6 specific USPs — real features, not adjectives"],
  "ctaVerb": "One strong action verb matching brand personality (e.g. Print, Scale, Book)",
  "productCategory": "e.g. B2B outreach automation",
  "adAngles": [
    {
      "industry": "Hyper-specific industry name — NOT 'tech companies', NOT 'logistics' — e.g. 'SaaS Founder-Led Sales Teams' or 'Commercial Insurance Brokers'",
      "badgeText": "FOR [INDUSTRY] — ALL CAPS, MAX 4 WORDS AFTER FOR — e.g. 'FOR IT MSPS' not 'FOR MANAGED SERVICE PROVIDERS'",
      "imageType": "one of: pain_point | outcome | social_proof | feature_highlight | competitor_swap",
      "buyingSignal": "The specific OBSERVABLE EVENT or moment that makes a company in this industry a perfect prospect RIGHT NOW. Not a pain point — the trigger. E.g. for recruiters: 'company just posted 3+ open roles matching the agency niche'. For MSPs: 'company lost their internal IT person'. For insurance: 'company just hit 50 employees'. One concrete sentence.",
      "painPoint": "The exact daily friction this industry has that the product eliminates — be specific to the role",
      "desiredOutcome": "What success looks like for this industry after using the product",
      "supportingData": "A real number, stat, or fact from the site or research that backs this angle — e.g. '$99/mo', '300 sequences free', 'used by 500+ teams'. Empty string only if truly nothing exists."
    }
  ]
}

RULES:
- Generate EXACTLY the number of angles requested
- Every industry must be from the APPROVED INDUSTRIES list — do not add any industry not on that list
- Every industry must be DIFFERENT — no two angles for the same industry
- badgeText: ALL CAPS, max 4 words after FOR, no articles ("a", "the")
- headlineDirection must be genuinely different for each angle (different emotional trigger, different framing)
- imageType: spread across all 5 types — no type used more than 6 times across 20 angles
- supportingData: pull real numbers from the site (pricing, user counts, time savings) — don't leave empty if data exists
- Pure JSON only — no markdown fences, no explanation`;

// ─── Headline system prompt ───────────────────────────────────────────────────

export const HEADLINE_SYSTEM = `You are a senior B2B ad copywriter. You write headlines that describe a SPECIFIC USE CASE for a specific industry — never generic benefits.

══ THE GOLDEN RULE ══
The headline describes EXACTLY what the product does for people IN this industry, using language THEY use about their own job. A person in this industry reads it and thinks "that's exactly my situation."

Study this gold standard:
  Industry: Recruiting & Staffing
  Headline line 1: "Find companies hiring"
  Headline line 2: "for the roles you fill."
  WHY: "companies hiring" = the exact buying signal for a recruiter. "roles you fill" = recruiter's own job language. It describes the product's mechanism (finding specific companies) applied to THIS industry's buying moment.

══ BUYING SIGNAL PATTERN ══
Every industry has a SPECIFIC MOMENT that makes a company a perfect prospect. Your job is to name that moment.

Examples of industry-specific buying signals:
• Recruiting → company just posted new roles → "Find companies hiring / for the roles you fill."
• IT MSPs → company's IT person just left → "Find businesses whose IT / support just walked out."
• Insurance Brokers → company hit 50 employees → "Find companies adding / their 50th employee."
• Marketing Agencies → brand just fired their agency → "Find brands whose last / agency went quiet."
• SaaS Sales → startup just raised funding → "Find startups that just / closed their Series A."
• Legal Services → company faces first audit → "Find businesses facing / their first compliance audit."
• Commercial Real Estate → company is expanding → "Find companies outgrowing / their current office."

THE BUYING SIGNAL is what turns a generic "find leads" into a specific use case. Each industry has a DIFFERENT signal — find it.

══ WORD COUNT — NON-NEGOTIABLE ══
- Line 1: 3-5 words
- Line 2: 3-5 words
- Total: 6-9 words max across both lines
- End line 2 with a period (calm, confident tone)
- NEVER exceed 5 words per line — cut ruthlessly

══ WORD STYLING ══
- Pick ONE word to italicise — typically a personal pronoun ("you", "your") or the most surprising specific word
- CTA: brand's ctaVerb + what THIS industry gets specifically (e.g. "Print Pipeline →", "Print Clients →", "Print Leads →")
- Never use "Print Revenue" or "Print Sales" — too generic

Also write adText: 1-2 sentence ad body copy (max 125 chars) for the Meta ad post. It must:
- speak directly to the pain/buying signal in this image
- be conversational, not generic
- NOT repeat the headline word-for-word
- end with a soft call to action

Return JSON only:
{ "line1": "...", "line2": "...", "italicWord": "oneWord", "cta": "Verb X →", "adText": "..." }`;

// ─── Per image-type copy rules ────────────────────────────────────────────────

export const IMAGE_TYPE_RULES: Record<ImageType, string> = {
  pain_point: `
Lead with a SPECIFIC BROKEN MOMENT — a situation the person in this industry faces daily.
Name the exact workflow or signal that is painful. Tone: empathetic, makes them feel seen.
Pattern: "Find [specific companies in the painful state]" or "[Specific bad thing] stops here."`.trim(),

  outcome: `
Lead with the EXACT RESULT after using the product — not vague aspiration, a concrete deliverable.
Show what is in the pipeline/calendar/inbox AFTER. Tone: calm confidence, present tense.
Pattern: "Find [specific companies at the right moment]" or "[Specific deliverable] while you sleep."`.trim(),

  social_proof: `
Lead with a peer-behavior signal or a real number from the site.
If supportingData has a stat, use it. If not, use plural social proof framing.
Tone: matter-of-fact, authoritative.
Pattern: "[Number] [industry] teams already [doing the thing]."`.trim(),

  feature_highlight: `
Name ONE specific product capability, translated into what it means for this industry.
No jargon — what does the feature literally find or do for someone in this role?
Pattern: "Find [specific companies] [using the specific mechanism]."`.trim(),

  competitor_swap: `
Reference the OLD workflow this industry uses (without naming competitors).
Attack the method (spreadsheets, cold calls, manual research) not the brand.
Tone: bold, makes them slightly embarrassed by the old way.
Pattern: "Ditch [old workflow]. Find [specific companies] instead."`.trim(),
};

// ─── Image prompt builder ─────────────────────────────────────────────────────
// IMPORTANT: Do NOT include per-word color instructions in the image prompt.
// gpt-image-2 renders color instructions as literal text in the image.
// Green exists ONLY in the badge fill/text and the CTA button — never in the headline.

export function buildImagePrompt(
  brand: BrandAnalysis,
  angle: AdAngle,
  copy: { line1: string; line2: string; italicWord: string; cta: string },
  adStyle: string,
  hasScreenshot: boolean,
): string {
  const subtitle = brand.founderOrSubtitle ? `"${brand.founderOrSubtitle}"` : 'none (omit this line)';

  const logoInstruction = hasScreenshot
    ? `From the uploaded website screenshot, extract ONLY the brand wordmark/logo — same letterforms, weight, spacing, colours. Reproduce it at a slightly larger size than a typical footer logo — roughly 22-24px equivalent, clearly readable but not dominating. Do NOT redesign it. Below it in lighter smaller text (~11px): ${subtitle}.`
    : `The brand name "${brand.name.toLowerCase()}" as a lowercase serif wordmark, dark charcoal, ~22-24px equivalent — clearly readable. Below it in lighter smaller text (~11px): ${subtitle}.`;

  return `Recreate this exact portrait ad card layout. Every zone and constraint below is mandatory.

${hasScreenshot ? `SOURCE IMAGE NOTE:
The uploaded image is a website screenshot. Extract ONLY the logo/wordmark from it.
Replace everything else entirely — build the ad fresh using the layout below.

` : ''}══ CANVAS ══
Size: portrait 9:16.
Background: warm parchment — a rich ivory with a golden undertone, like aged cream paper. Hex: #E8DDCA. Flat, no gradients, no texture.
Watermark: very faint ghosted dollar bill (George Washington portrait) in the lower 35% of the canvas only. Opacity 5%. Must not appear behind or near any text.

TOP PADDING: The first 18% of the canvas height (from the top edge) is completely empty — pure background colour, nothing else. This is mandatory breathing room. The logo begins at 18% from the top, not before.

══ ZONE 1 — LOGO (top center, 18-22% from top) ══
${logoInstruction}

══ ZONE 2 — BADGE (centered, 30-36% from top) ══
A compact pill (rounded rectangle).
Fill: pale sage green (#C5D8BE). No border. No shadow.
Inside text: "${angle.badgeText}"
Style: ALL CAPS, small-caps style, letter-spaced, font-size very small (~10px equivalent), dark forest green text (#2D5A3D).
Pill is compact — padding 10px top/bottom, 18px left/right. Width fits text content only, not full canvas width.

══ ZONE 3 — HEADLINE (centered, 40-65% from top) ══
Font: Playfair Display Black, or New York Times headline serif, or Domaine Display — heavy editorial serif, weight 800-900, strong contrast between thick and thin strokes. Centre-aligned.

FONT SIZE RULE — small-to-medium, deliberately restrained:
Target size: ~32-38px equivalent at 1024px canvas width. This is intentionally modest — think magazine article subheading, not a billboard.
Each line spans 60-75% of canvas width maximum. Lines should NOT fill edge to edge.
If the headline is long and would squash at 2 lines, reduce to ~28-32px and allow up to 3 lines.
Never compress or squash — always go smaller and use an extra line instead.
All lines use the exact same font size throughout.
Line-height: 1.2 — clear readable gap between lines.
Letter-spacing: 0em (normal).

Line 1 text: "${copy.line1}"
Line 2 text: "${copy.line2}"

ITALIC + COLOR: The italic word in the headline is "${copy.italicWord}". Render it in the italic variant of the same serif font AND in dark forest green (#2D5A3D). All other headline words are upright bold and dark charcoal (#1A1A1A).

COLOR SYSTEM — green appears in exactly 3 places:
1. Badge text (#2D5A3D)
2. CTA button fill (#1B4332)
3. The italic word in the headline (#2D5A3D — same as badge text)
Nowhere else. No other coloured text anywhere in the image.

CRITICAL: Render headline text EXACTLY as written. Do not add, remove, or rearrange words. Maximum 3 lines if needed. Never squash.

══ ZONE 4 — CTA BUTTON (centered, 68-75% from top) ══
Rounded rectangle. Fill: dark forest green (#1B4332). No shadow. No border.
Text inside: "${copy.cta}" — white, clean medium-weight sans-serif, ~14px equivalent.
Button padding: 12px top/bottom, 28px left/right. Button width fits the text — not full width.

══ SPACING BETWEEN ZONES ══
Logo to badge: ~38px gap
Badge to headline: ~26px gap
Headline to button: ~36px gap
Whitespace below button: >20% of canvas height.

══ ABSOLUTE CONSTRAINTS ══
1. Only these 4 zones exist. No extra text, no icons, no decorative elements, nothing else.
2. Headline: max 3 lines. Exactly the words given. Never squash.
3. Watermark: lower 35% only, never overlapping text.
4. Background: flat warm parchment (#E8DDCA) — no vignette, no gradient.
5. No people, no hands, no photography, no UI screenshots.
6. Pill badge stays compact — does not stretch to canvas edges.

${adStyle}

Reference aesthetic: think Monocle magazine meets a premium SaaS landing page. Clean, editorial, confident. Lots of breathing room.`;
}
