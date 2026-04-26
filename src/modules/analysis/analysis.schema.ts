import { z } from 'zod';

export const createAnalysisSchema = z.object({
  url: z.string().url('Must be a valid URL'),
  formats: z
    .array(z.enum(['SINGLE_IMAGE', 'VIDEO', 'CAROUSEL']))
    .optional()
    .default(['SINGLE_IMAGE', 'VIDEO', 'CAROUSEL']),
});

export type CreateAnalysisInput = z.infer<typeof createAnalysisSchema>;
