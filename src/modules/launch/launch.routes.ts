import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { validate } from '../../middleware/validate';
import { launchController } from './launch.controller';
import { launchSchema } from './launch.schema';

const router = Router();

router.post('/', validate(launchSchema), asyncHandler((req, res) => launchController.launch(req, res)));
router.get('/status/:id', asyncHandler((req, res) => launchController.getStatus(req, res)));

export default router;
