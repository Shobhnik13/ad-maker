import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { validateQuery } from '../../middleware/validate';
import { metricsController } from './metrics.controller';
import { dateRangeSchema } from './metrics.schema';

const router = Router();

router.get('/campaigns/:id', validateQuery(dateRangeSchema), asyncHandler((req, res) => metricsController.getCampaignMetrics(req, res)));
router.get('/ads/:adId', validateQuery(dateRangeSchema), asyncHandler((req, res) => metricsController.getAdMetrics(req, res)));
router.get('/summary', validateQuery(dateRangeSchema), asyncHandler((req, res) => metricsController.getSummary(req, res)));

export default router;
