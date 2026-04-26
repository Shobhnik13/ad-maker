import type { Request, Response } from 'express';
import { StatusCodes } from 'http-status-codes';
import { adsService } from './ads.service';
import type { GenerateAdsInput } from './ads.schema';

export class AdsController {
  async generate(req: Request, res: Response): Promise<void> {
    const ad = await adsService.generateAds(req.body as GenerateAdsInput);
    res.status(StatusCodes.ACCEPTED).json({ success: true, data: ad });
  }

  async getById(req: Request, res: Response): Promise<void> {
    const ad = await adsService.getById(req.params['id'] ?? '');
    res.json({ success: true, data: ad });
  }

  async getStatus(req: Request, res: Response): Promise<void> {
    const status = await adsService.getStatus(req.params['id'] ?? '');
    res.json({ success: true, data: status });
  }
}

export const adsController = new AdsController();
