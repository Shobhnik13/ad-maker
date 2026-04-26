import dotenv from 'dotenv';

dotenv.config();

function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value) throw new Error(`Missing required environment variable: ${key}`);
  return value;
}

function optionalEnv(key: string, fallback: string): string {
  return process.env[key] ?? fallback;
}

export const config = {
  nodeEnv: optionalEnv('NODE_ENV', 'development'),
  port: parseInt(optionalEnv('PORT', '3000'), 10),

  redis: {
    host: optionalEnv('REDIS_HOST', 'localhost'),
    port: parseInt(optionalEnv('REDIS_PORT', '6379'), 10),
    password: process.env['REDIS_PASSWORD'] || undefined,
  },

  gemini: {
    apiKey: requireEnv('GEMINI_API_KEY'),
    model: optionalEnv('GEMINI_MODEL', 'gemini-2.5-flash'),
  },

  mockGeneration: optionalEnv('MOCK_GENERATION', 'false') === 'true',

  openai: {
    apiKey: requireEnv('OPENAI_API_KEY'),
    imageModel: optionalEnv('OPENAI_IMAGE_MODEL', 'gpt-image-2'),
    imageQuality: optionalEnv('OPENAI_IMAGE_QUALITY', 'medium'),
  },

  fal: {
    key: requireEnv('FAL_KEY'),
    fluxModel: optionalEnv('FAL_FLUX_MODEL', 'fal-ai/flux-2').trim(),
    seedanceTextModel: optionalEnv('FAL_SEEDANCE_TEXT_MODEL', 'bytedance/seedance-2.0/text-to-video').trim(),
    seedanceImageModel: optionalEnv('FAL_SEEDANCE_IMAGE_MODEL', 'bytedance/seedance-2.0/fast/image-to-video').trim(),
    imageCount: parseInt(optionalEnv('FAL_IMAGE_COUNT', '1'), 10),
  },

  meta: {
    appId: requireEnv('META_APP_ID'),
    appSecret: requireEnv('META_APP_SECRET'),
    accessToken: requireEnv('META_ACCESS_TOKEN'),
    adAccountId: requireEnv('META_AD_ACCOUNT_ID'),
    apiVersion: optionalEnv('META_API_VERSION', 'v22.0'),
  },

  rateLimit: {
    windowMs: parseInt(optionalEnv('RATE_LIMIT_WINDOW_MS', '900000'), 10),
    max: parseInt(optionalEnv('RATE_LIMIT_MAX', '100'), 10),
    analysisMax: parseInt(optionalEnv('RATE_LIMIT_ANALYSIS_MAX', '10'), 10),
  },

  cors: {
    allowedOrigins: optionalEnv('CORS_ALLOWED_ORIGINS', 'http://localhost:3000')
      .split(',')
      .map((o) => o.trim()),
  },
} as const;
