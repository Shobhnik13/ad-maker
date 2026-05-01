import OpenAI from 'openai';
import { v4 as uuidv4 } from 'uuid';
import { config } from '../../../config/index';
import { logger } from '../../../config/logger';
import { firecrawlService } from '../../firecrawl/firecrawl.service';
import { exaService } from '../../exa/exa.service';
import { TOOLS, MAX_TOOL_CALLS } from './tools';
import { RESEARCH_SYSTEM } from './prompts';
import { generateImagePrompt, generateVideoAndScript, generateEditPrompt, generateEditPrompts } from './generators';
import type { CompetitiveIntel } from '../../exa/exa.service';
import type { WebsiteAnalysis, AdCopy, AdFormat, VisualIntelligence, AdScript } from '../../../types/models';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function clean(v: string | null | undefined): string | null {
  if (!v || v === 'null' || v.trim() === '') return null;
  return v.trim();
}

function cleanArr(arr: unknown): string[] {
  return Array.isArray(arr)
    ? (arr as string[]).filter((v) => v && v !== 'null' && String(v).trim())
    : [];
}

function emptyIntel(): CompetitiveIntel {
  return { competitors: [], positiveReviews: [], userComplaints: [], whyUsersLeave: [], unmetNeeds: [], featureGaps: [], userExpectations: [], competitorInsights: [], rawSynthesis: '' };
}

// ─── Raw research types ───────────────────────────────────────────────────────

type RawProduct = { name?: string; description?: string; keyFeatures?: string[]; benefits?: string[]; priceRange?: string; guarantee?: string; visualAppearance?: string };
type RawAudience = { ageRange?: string; gender?: string; interests?: string[]; painPoints?: string[]; aspirations?: string[]; demographics?: string[]; lifestyle?: string; objections?: string[] };
type RawBrand = { name?: string; tagline?: string; tone?: string; primaryColor?: string; brandVoice?: string; brandStory?: string };
type RawBlock = { headlines?: string[]; descriptions?: string[]; ctas?: string[]; hashtags?: string[] };
type RawVI = { productAppearance?: string; idealScene?: string; customerProfile?: string; emotionalMood?: string; settingKeywords?: string[] };
type RawSocialProof = { testimonialQuotes?: string[]; stats?: string[]; pressLogos?: string[]; rating?: string };
type RawOfferMechanics = { hasDiscount?: boolean; discountDetails?: string; hasGuarantee?: boolean; guaranteeDetails?: string; hasFreeShipping?: boolean; freeShippingThreshold?: string; urgencyLanguage?: string[] };
type RawEmotionalHooks = { fearTriggers?: string[]; aspirationTriggers?: string[]; identityStatements?: string[]; outcomeStatements?: string[] };
type RawCompetitorPositioning = { competitors?: string[]; differentiators?: string[]; targetedComparisons?: string[] };

// ─── Agent service ────────────────────────────────────────────────────────────

export class OpenAIAgentService {
  private client: OpenAI;

  constructor() {
    this.client = new OpenAI({ apiKey: config.openai.apiKey });
  }

  async runAnalysis(url: string): Promise<WebsiteAnalysis> {
    logger.info('[AGENT] Starting research agent', { url, model: config.openai.agentModel });

    // Step 1: Research agent → structured brand context
    const { raw, intel } = await this.runResearchAgent(url);

    // Step 2: Detect product type + build context string for prompt generators
    const productType: 'physical_dtc' | 'digital_tech' =
      (raw['productType'] as string) === 'digital_tech' ? 'digital_tech' : 'physical_dtc';

    const contextStr = JSON.stringify({
      brand: raw['brand'],
      products: raw['products'],
      audience: raw['audience'],
      usps: raw['usps'],
      socialProof: raw['socialProof'],
      offerMechanics: raw['offerMechanics'],
      emotionalHooks: raw['emotionalHooks'],
      visualIntelligence: raw['visualIntelligence'],
      competitors: raw['competitors'],
      rawResearchNotes: raw['rawResearchNotes'],
      ugcPotential: raw['ugcPotential'],
      ctaLanguage: raw['ctaLanguage'],
      productType,
    });

    logger.info('[AGENT] Research done — extracting website images + spinning prompt generators', {
      contextChars: contextStr.length,
      productType,
      competitors: cleanArr(raw['competitors']),
    });

    // Step 3: Screenshots + video prompt in parallel (screenshot = universal source, works on ANY site)
    const [screenshots, videoAndScript] = await Promise.all([
      firecrawlService.getScreenshots(url),
      generateVideoAndScript(this.client, config.openai.agentModel, contextStr),
    ]);

    logger.info('[AGENT] Screenshots captured', { count: screenshots.length, urls: screenshots.map((s) => s.slice(0, 80)) });

    // Step 4: Generate 3 variant prompts + fallback single prompt — in parallel
    const [editPrompts, editPrompt, imagePrompt] = await Promise.all([
      generateEditPrompts(this.client, config.openai.agentModel, contextStr, screenshots, productType),
      generateEditPrompt(this.client, config.openai.agentModel, contextStr, screenshots, productType),
      generateImagePrompt(this.client, config.openai.agentModel, contextStr, screenshots, productType),
    ]);

    // Source image = first screenshot (real rendered page — works for ANY website/platform)
    const sourceImageUrl = screenshots[0] ?? null;

    logger.info('[AGENT] All prompts generated', {
      productType,
      variantPromptsCount: editPrompts.length,
      editPromptWords: editPrompt.split(' ').length,
      imagePromptWords: imagePrompt.split(' ').length,
      sourceImageUrl: sourceImageUrl ? sourceImageUrl.slice(0, 80) : 'none — will generate',
      seedancePromptChars: videoAndScript.seedancePrompt.length,
      scriptHook: videoAndScript.scriptBlock.hook?.slice(0, 80),
      hookVariants: videoAndScript.hookVariants.length,
    });

    return this.mapToWebsiteAnalysis(url, raw, intel, imagePrompt, editPrompt, editPrompts, sourceImageUrl, screenshots, videoAndScript.seedancePrompt, videoAndScript.scriptBlock);
  }

  // ─── Research agent loop ────────────────────────────────────────────────────

  private async runResearchAgent(url: string): Promise<{ raw: Record<string, unknown>; intel: CompetitiveIntel }> {
    const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      {
        role: 'user',
        content: `Research this brand and return the complete JSON.\n\nURL: ${url}\n\nSteps:\n1. firecrawl_map(${url})\n2. firecrawl_scrape(top 5 pages)\n3. exa_research(brandName, brandUrl, productCategory)\n4. Output JSON\n\nBrand name must be spelled EXACTLY as on the site. rawResearchNotes must contain REAL user language from Exa.`,
      },
    ];

    let toolCallCount = 0;
    let lastIntel: CompetitiveIntel = emptyIntel();

    while (true) {
      const atLimit = toolCallCount >= MAX_TOOL_CALLS;

      const response = await this.client.chat.completions.create({
        model: config.openai.agentModel,
        messages: [{ role: 'system', content: RESEARCH_SYSTEM }, ...messages],
        tools: atLimit ? undefined : TOOLS,
        tool_choice: atLimit ? undefined : 'auto',
        temperature: 0.2,
        max_tokens: 6_000,
      });

      const msg = response.choices[0]?.message;
      if (!msg) throw new Error('[AGENT] Empty response');

      messages.push(msg as OpenAI.Chat.Completions.ChatCompletionMessageParam);
      const finish = response.choices[0]?.finish_reason;

      if (finish === 'stop' || !msg.tool_calls?.length) {
        const text = msg.content ?? '';
        logger.info('[AGENT] Research complete', { chars: text.length });
        const match = text.match(/\{[\s\S]*\}/);
        if (!match) throw new Error('[AGENT] No JSON in research response');
        const raw = JSON.parse(match[0]) as Record<string, unknown>;
        return { raw, intel: lastIntel };
      }

      if (atLimit) {
        messages.push({ role: 'user', content: 'TOOL LIMIT REACHED. Output the JSON now using data collected.' });
        continue;
      }

      const fnCalls = msg.tool_calls.filter(
        (tc): tc is OpenAI.Chat.Completions.ChatCompletionMessageFunctionToolCall => tc.type === 'function'
      );

      const results = await Promise.all(
        fnCalls.map(async (tc) => {
          toolCallCount++;
          logger.info('[AGENT] Tool call', { tool: tc.function.name, callNo: toolCallCount });
          const args = JSON.parse(tc.function.arguments) as Record<string, unknown>;
          const content = await this.executeTool(tc.function.name, args);

          if (tc.function.name === 'exa_research' && content && typeof content === 'object' && 'competitors' in content) {
            lastIntel = content as CompetitiveIntel;
          }

          return {
            role: 'tool' as const,
            tool_call_id: tc.id,
            content: typeof content === 'string' ? content : JSON.stringify(content),
          };
        })
      );

      messages.push(...results);

      if (toolCallCount >= MAX_TOOL_CALLS - 1) {
        messages.push({ role: 'user', content: `Used ${toolCallCount}/${MAX_TOOL_CALLS} tool calls. Output the JSON now.` });
      }
    }
  }

  // ─── Tool executor ──────────────────────────────────────────────────────────

  private async executeTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    try {
      if (name === 'firecrawl_map') {
        const links = await firecrawlService.mapSite(args['url'] as string);
        return { links, count: links.length };
      }
      if (name === 'firecrawl_scrape') {
        return await firecrawlService.scrapePages(args['urls'] as string[]);
      }
      if (name === 'exa_research') {
        const intel = await exaService.deepResearch(
          args['brandName'] as string,
          args['productCategory'] as string,
          '',
          args['brandUrl'] as string,
        );
        logger.info('[AGENT] exa_research result', { competitors: intel.competitors, synthesisChars: intel.rawSynthesis.length });
        return intel;
      }
      return `Unknown tool: ${name}`;
    } catch (err) {
      logger.warn('[AGENT] Tool failed', { name, err: String(err) });
      return `Error: ${String(err)}`;
    }
  }

  // ─── Map raw research → WebsiteAnalysis ────────────────────────────────────

  private mapToWebsiteAnalysis(
    url: string,
    raw: Record<string, unknown>,
    intel: CompetitiveIntel,
    imagePrompt: string,
    editPrompt: string,
    editPrompts: string[],
    sourceImageUrl: string | null,
    allScreenshots: string[],
    videoPrompt: string,
    adScript: AdScript,
  ): WebsiteAnalysis {
    const brand = (raw['brand'] ?? {}) as RawBrand;
    const audience = (raw['audience'] ?? {}) as RawAudience;
    const rawProducts = (raw['products'] ?? []) as RawProduct[];
    const vi = raw['visualIntelligence'] as RawVI | undefined;
    const sp = raw['socialProof'] as RawSocialProof | undefined;
    const om = raw['offerMechanics'] as RawOfferMechanics | undefined;
    const eh = raw['emotionalHooks'] as RawEmotionalHooks | undefined;
    const cp = raw['competitorPositioning'] as RawCompetitorPositioning | undefined;

    const allCompetitors = [...new Set([...intel.competitors, ...cleanArr(raw['competitors'])])];

    const spHighlight = [
      clean(sp?.rating),
      clean(sp?.stats?.[0]),
      clean(sp?.testimonialQuotes?.[0]?.slice(0, 80)),
    ].filter(Boolean).join(' · ') || null;

    const visualIntelligence: VisualIntelligence | undefined = vi
      ? {
          productAppearance: clean(vi.productAppearance),
          idealScene: clean(vi.idealScene),
          customerProfile: clean(vi.customerProfile),
          emotionalMood: clean(vi.emotionalMood),
          settingKeywords: cleanArr(vi.settingKeywords),
        }
      : undefined;

    const adCopies: AdCopy[] = (['SINGLE_IMAGE', 'VIDEO'] as AdFormat[]).map((fmt) => {
      const b = (raw[fmt] ?? {}) as RawBlock;
      const ctas = cleanArr(b.ctas) as AdCopy['ctas'];
      return {
        format: fmt,
        headlines: (b.headlines ?? []).slice(0, 5),
        descriptions: (b.descriptions ?? []).slice(0, 3),
        ctas: ctas.length ? ctas : ['LEARN_MORE'],
        hashtags: (b.hashtags ?? []).slice(0, 5),
      };
    });

    logger.info('[AGENT] Analysis mapped', {
      brand: brand.name,
      competitors: allCompetitors,
      imagePromptWords: imagePrompt.split(' ').length,
      videoPromptWords: videoPrompt.split(' ').length,
      scriptHook: adScript.hook,
    });

    return {
      id: uuidv4(),
      url,
      createdAt: new Date().toISOString(),
      brand: {
        name: clean(brand.name) ?? 'Unknown Brand',
        tagline: clean(brand.tagline),
        tone: (['professional', 'playful', 'luxury', 'minimalist', 'bold'].includes(brand.tone ?? '')
          ? brand.tone
          : 'professional') as WebsiteAnalysis['brand']['tone'],
        primaryColor: clean(brand.primaryColor),
      },
      products: rawProducts.map((p) => ({
        name: p.name ?? '',
        description: p.description ?? '',
        keyFeatures: cleanArr(p.keyFeatures),
        priceRange: clean(p.priceRange),
      })),
      audience: {
        ageRange: clean(audience.ageRange),
        interests: cleanArr(audience.interests),
        painPoints: cleanArr(audience.painPoints),
        demographics: cleanArr(audience.demographics),
      },
      usps: cleanArr(raw['usps']),
      keywords: cleanArr(raw['keywords']),
      adCopies,
      visualIntelligence,
      agentPrompts: {
        competitors: allCompetitors,
        imagePrompt,
        editPrompt: editPrompt || null,
        editPrompts: editPrompts.length > 0 ? editPrompts : undefined,
        videoPrompt,
        adScript,
        sourceImageUrl: sourceImageUrl ?? null,
        allScreenshots: allScreenshots.length > 0 ? allScreenshots : undefined,
      },
      _extended: {
        brandVoice: clean(brand.brandVoice),
        socialProofHighlight: spHighlight,
        ugcPotential: clean(raw['ugcPotential'] as string),
        offerMechanics: om ?? null,
        emotionalHooks: eh
          ? {
              fearTriggers: cleanArr(eh.fearTriggers),
              aspirationTriggers: cleanArr(eh.aspirationTriggers),
              identityStatements: cleanArr(eh.identityStatements),
              outcomeStatements: cleanArr(eh.outcomeStatements),
            }
          : null,
        competitorPositioning: {
          competitors: allCompetitors,
          differentiators: cleanArr(cp?.differentiators),
          targetedComparisons: cleanArr(cp?.targetedComparisons),
        },
        audienceLifestyle: clean(audience.lifestyle),
        audienceAspirations: cleanArr(audience.aspirations),
        audienceObjestions: cleanArr(audience.objections),
        productVisualAppearance: clean(rawProducts[0]?.visualAppearance),
        productGuarantee: clean(rawProducts[0]?.guarantee),
        ctaLanguage: cleanArr(raw['ctaLanguage']),
        competitiveIntel: {
          userComplaints: intel.userComplaints,
          unmetNeeds: intel.unmetNeeds,
          featureGaps: intel.featureGaps,
          userExpectations: intel.userExpectations,
          competitorInsightsSummary: intel.competitorInsights.length
            ? intel.competitorInsights.map((c) => `${c.name}: ${c.adHooks.slice(0, 3).join(' | ')}`).join('\n')
            : null,
        },
      },
    };
  }
}

export const openaiAgentService = new OpenAIAgentService();
