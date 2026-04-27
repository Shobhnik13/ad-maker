import { z } from 'zod';

export const launchSchema = z.object({
  url: z.string().url('Must be a valid URL'),
  campaignName: z.string().min(1).max(100),
  objective: z
    .enum(['OUTCOME_TRAFFIC', 'OUTCOME_AWARENESS', 'OUTCOME_LEADS', 'OUTCOME_SALES'])
    .default('OUTCOME_TRAFFIC'),
  dailyBudget: z.number().int().min(100, 'Minimum daily budget is 100 cents').default(1000),
  bidStrategy: z.string().default('LOWEST_COST_WITHOUT_CAP'),
  targeting: z
    .object({
      ageMin: z.number().int().min(13).max(65).default(18),
      ageMax: z.number().int().min(13).max(65).default(65),
      genders: z.array(z.union([z.literal(1), z.literal(2)])).default([1, 2]),
      geoLocations: z.object({
        countries: z.array(z.string()).optional(),
        cities: z
          .array(z.object({ key: z.string(), name: z.string(), radius: z.number().default(25) }))
          .optional(),
      }),
      interests: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
    })
    .default({ geoLocations: { countries: ['US'] } }),
  pageId: z.string().optional(),
  websiteUrl: z.string().url().optional(),
  schedule: z
    .object({
      startTime: z.string().default(() => new Date().toISOString()),
      endTime: z.string().nullable().optional().default(null),
    })
    .default({}),
  formats: z
    .array(z.enum(['SINGLE_IMAGE', 'VIDEO']))
    .default(['SINGLE_IMAGE', 'VIDEO']),
  imageOptions: z
    .object({
      numImages: z.number().int().min(1).max(4).optional().default(1),
    })
    .default({}),
});

export type LaunchInput = z.infer<typeof launchSchema>;
