import { z } from 'zod';

const targetingSchema = z.object({
  ageMin: z.number().int().min(13).max(65).default(18),
  ageMax: z.number().int().min(13).max(65).default(65),
  genders: z.array(z.union([z.literal(1), z.literal(2)])).default([1, 2]),
  geoLocations: z.object({
    countries: z.array(z.string()).optional(),
    cities: z
      .array(
        z.object({
          key: z.string(),
          name: z.string(),
          radius: z.number().default(25),
        })
      )
      .optional(),
  }),
  interests: z
    .array(z.object({ id: z.string(), name: z.string() }))
    .optional(),
});

export const createCampaignSchema = z.object({
  adId: z.string().min(1, 'adId is required'),
  name: z.string().min(1).max(100),
  objective: z
    .enum(['OUTCOME_TRAFFIC', 'OUTCOME_AWARENESS', 'OUTCOME_LEADS', 'OUTCOME_SALES'])
    .default('OUTCOME_TRAFFIC'),
  dailyBudget: z.number().int().min(100, 'Minimum daily budget is 100 cents'),
  bidStrategy: z.string().optional().default('LOWEST_COST_WITHOUT_CAP'),
  targeting: targetingSchema,
  pageId: z.string().optional(),
  websiteUrl: z.string().url().optional(),
  schedule: z.object({
    startTime: z.string(),
    endTime: z.string().nullable().optional().default(null),
  }),
});

export const updateCampaignSchema = z.object({
  status: z.enum(['ACTIVE', 'PAUSED']).optional(),
  dailyBudget: z.number().int().min(100).optional(),
});

export type CreateCampaignInput = z.infer<typeof createCampaignSchema>;
export type UpdateCampaignInput = z.infer<typeof updateCampaignSchema>;
