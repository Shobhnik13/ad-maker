import { z } from 'zod';

export const generateAdsSchema = z.object({
  analysisId: z.string().min(1, 'analysisId is required'),
  formats: z
    .array(z.enum(['SINGLE_IMAGE', 'VIDEO', 'CAROUSEL']))
    .optional()
    .default(['SINGLE_IMAGE', 'VIDEO']),
  imageOptions: z
    .object({
      width: z.number().int().min(256).max(2048).optional().default(1024),
      height: z.number().int().min(256).max(2048).optional().default(1024),
      numImages: z.number().int().min(1).max(4).optional().default(3),
      guidanceScale: z.number().min(1).max(20).optional().default(3.5),
    })
    .optional()
    .default({}),
  videoOptions: z
    .object({
      duration: z.union([z.literal(5), z.literal(10), z.literal(15)]).optional().default(5),
      aspectRatio: z.enum(['16:9', '9:16', '1:1']).optional().default('16:9'),
    })
    .optional()
    .default({}),
});

export type GenerateAdsInput = z.infer<typeof generateAdsSchema>;
