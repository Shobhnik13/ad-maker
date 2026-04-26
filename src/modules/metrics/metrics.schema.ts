import { z } from 'zod';

export const dateRangeSchema = z.object({
  since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format: YYYY-MM-DD'),
  until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format: YYYY-MM-DD'),
});

export type DateRangeInput = z.infer<typeof dateRangeSchema>;
