import type { Request, Response } from 'express';
import { StatusCodes } from 'http-status-codes';
import { campaignsService } from './campaigns.service';
import type { CreateCampaignInput, UpdateCampaignInput } from './campaigns.schema';

export class CampaignsController {
  async create(req: Request, res: Response): Promise<void> {
    const campaign = await campaignsService.create(req.body as CreateCampaignInput);
    res.status(StatusCodes.ACCEPTED).json({ success: true, data: campaign });
  }

  async getById(req: Request, res: Response): Promise<void> {
    const campaign = await campaignsService.getById(req.params['id'] ?? '');
    res.json({ success: true, data: campaign });
  }

  async update(req: Request, res: Response): Promise<void> {
    const campaign = await campaignsService.updateStatus(
      req.params['id'] ?? '',
      req.body as UpdateCampaignInput
    );
    res.json({ success: true, data: campaign });
  }
}

export const campaignsController = new CampaignsController();
