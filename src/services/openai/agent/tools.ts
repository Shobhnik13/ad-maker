import type OpenAI from 'openai';

const MAX_TOOL_CALLS = parseInt(process.env['AGENT_MAX_TOOL_CALLS'] ?? '10', 10);
export { MAX_TOOL_CALLS };

export const TOOLS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'firecrawl_map',
      description: 'Discover all internal URLs on the brand website. Call this FIRST.',
      parameters: {
        type: 'object',
        properties: { url: { type: 'string' } },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'firecrawl_scrape',
      description: 'Scrape full content of up to 5 URLs. Pick: homepage, about/story, product, reviews/testimonials, pricing.',
      parameters: {
        type: 'object',
        properties: {
          urls: { type: 'array', items: { type: 'string' }, maxItems: 5 },
        },
        required: ['urls'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'exa_research',
      description: 'Search for competitive intelligence — competitors, Reddit complaints, user reviews, ad hooks. Call ONCE after scraping.',
      parameters: {
        type: 'object',
        properties: {
          brandName: { type: 'string' },
          brandUrl: { type: 'string' },
          productCategory: { type: 'string' },
        },
        required: ['brandName', 'brandUrl', 'productCategory'],
      },
    },
  },
];
