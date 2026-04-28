import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { validate } from '../../middleware/validate';
import { launchController } from './launch.controller';
import { launchSchema } from './launch.schema';

// Mounted at /api/v1/launch  (existing endpoints, kept for frontend backward compat)
const launchRouter = Router();
launchRouter.post('/', validate(launchSchema), asyncHandler((req, res) => launchController.launch(req, res)));
launchRouter.get('/status/:id', asyncHandler((req, res) => launchController.getStatus(req, res)));

// Mounted at /api/v1/launches  (new history/dashboard endpoints)
const launchesRouter = Router();
launchesRouter.get('/statuses', asyncHandler((req, res) => launchController.listStatuses(req, res)));
launchesRouter.get('/', asyncHandler((req, res) => launchController.listLaunches(req, res)));
launchesRouter.post('/:id/generate', asyncHandler((req, res) => launchController.generate(req, res)));
launchesRouter.get('/:id/analytics', asyncHandler((req, res) => launchController.getAnalytics(req, res)));
launchesRouter.get('/:id', asyncHandler((req, res) => launchController.getLaunch(req, res)));

export { launchRouter, launchesRouter };
export default launchRouter;
