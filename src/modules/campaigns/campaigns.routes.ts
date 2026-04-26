import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { validate } from '../../middleware/validate';
import { campaignsController } from './campaigns.controller';
import { createCampaignSchema, updateCampaignSchema } from './campaigns.schema';

const router = Router();

router.post('/', validate(createCampaignSchema), asyncHandler((req, res) => campaignsController.create(req, res)));
router.get('/:id', asyncHandler((req, res) => campaignsController.getById(req, res)));
router.patch('/:id', validate(updateCampaignSchema), asyncHandler((req, res) => campaignsController.update(req, res)));

export default router;
