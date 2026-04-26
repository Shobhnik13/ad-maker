import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { validate } from '../../middleware/validate';
import { analysisController } from './analysis.controller';
import { createAnalysisSchema } from './analysis.schema';

const router = Router();

router.post('/', validate(createAnalysisSchema), asyncHandler((req, res) => analysisController.create(req, res)));
router.get('/:id', asyncHandler((req, res) => analysisController.getById(req, res)));

export default router;
       