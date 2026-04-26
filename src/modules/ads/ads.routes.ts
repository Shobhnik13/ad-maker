import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { validate } from '../../middleware/validate';
import { adsController } from './ads.controller';
import { generateAdsSchema } from './ads.schema';

const router = Router();

router.post('/generate', validate(generateAdsSchema), asyncHandler((req, res) => adsController.generate(req, res)));
router.post('/:id/recover', asyncHandler((req, res) => adsController.recover(req, res)));
router.get('/:id/status', asyncHandler((req, res) => adsController.getStatus(req, res)));
router.get('/:id/preview', asyncHandler((req, res) => adsController.preview(req, res)));
router.get('/:id', asyncHandler((req, res) => adsController.getById(req, res)));

export default router;
