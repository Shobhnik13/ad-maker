import OpenAI from 'openai';
import { config } from '../../config/index';
import { logger } from '../../config/logger';
import type { CompetitorAd } from '../apify/apify.service';

export class OpenAICompetitorService {
  private client: OpenAI;

  constructor() {
    this.client = new OpenAI({ apiKey: config.openai.apiKey });
  }

  async analyzeCompetitorAds(ads: CompetitorAd[], brandName: string): Promise<string> {
    const adSummaries = ads
      .filter((a) => a.copy.length > 0)
      .map((a) => `[${a.competitor}] "${a.copy}"${a.cta ? ` | CTA: ${a.cta}` : ''}`)
      .join('\n');

    const prompt = `You are a creative strategist analyzing competitor ads for ${brandName}.

Here are ${ads.length} real ads from competitors in this niche:
${adSummaries}

Analyze these ads and write 3-4 sentences covering:
1. What creative angles and hooks appear most often
2. What CTAs and offers dominate
3. What emotional triggers they use
4. What ${brandName} should do DIFFERENTLY to stand out

Be specific and actionable. This will directly inform ad creative decisions.
Return only the analysis, no headers or labels.`;

    try {
      const response = await this.client.chat.completions.create({
        model: config.openai.analysisModel,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.4,
      });

      const text = response.choices[0]?.message?.content?.trim() ?? '';
      if (!text) throw new Error('Empty response');

      logger.info('[COMPETITOR] GPT competitor analysis done', {
        brandName,
        adsAnalyzed: ads.length,
        preview: text.slice(0, 100),
      });

      return text;
    } catch (err) {
      logger.warn('[COMPETITOR] GPT competitor analysis failed', { err: String(err) });
      return '';
    }
  }
}

export const openaiCompetitorService = new OpenAICompetitorService();
