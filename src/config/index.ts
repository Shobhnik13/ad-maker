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
  
  parallel: {
    apiKey: optionalEnv('PARALLEL_API_KEY', ''),
  },

  serper: {
    apiKey: optionalEnv('SERPER_API_KEY', ''),
  },

  apify: {
    token: optionalEnv('APIFY_TOKEN', ''),
  },

  mockGeneration: optionalEnv('MOCK_GENERATION', 'false') === 'true',

  openai: {
    apiKey: requireEnv('OPENAI_API_KEY'),
    imageModel: optionalEnv('OPENAI_IMAGE_MODEL', 'gpt-image-2'),
    imageQuality: optionalEnv('OPENAI_IMAGE_QUALITY', 'medium'),
    analysisModel: optionalEnv('OPENAI_ANALYSIS_MODEL', 'gpt-4o-mini'),
  },

  fal: {
    key: requireEnv('FAL_KEY'),
    seedanceTextModel: optionalEnv('FAL_SEEDANCE_TEXT_MODEL', 'bytedance/seedance-2.0/text-to-video').trim(),
    seedanceImageModel: optionalEnv('FAL_SEEDANCE_IMAGE_MODEL', 'bytedance/seedance-2.0/fast/image-to-video').trim(),
  },

  meta: {
    appId: requireEnv('META_APP_ID'),
    appSecret: requireEnv('META_APP_SECRET'),
    accessToken: requireEnv('META_ACCESS_TOKEN'),
    adAccountId: requireEnv('META_AD_ACCOUNT_ID'),
    pageId: optionalEnv('META_PAGE_ID', ''),
    apiVersion: optionalEnv('META_API_VERSION', 'v22.0'),
  },

  mongoUri: process.env['MONGODB_URI'] ?? process.env['MONGO_URI'] ?? 'mongodb://localhost:27017/campfire',

  r2: {
    accountId: optionalEnv('R2_ACCOUNT_ID', ''),
    accessKeyId: optionalEnv('R2_ACCESS_KEY_ID', ''),
    secretAccessKey: optionalEnv('R2_SECRET_ACCESS_KEY', ''),
    bucket: optionalEnv('R2_BUCKET', ''),
    publicUrl: optionalEnv('R2_PUBLIC_URL', ''),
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
