import type { Request, Response } from 'express';
import { StatusCodes } from 'http-status-codes';
import { analysisService } from './analysis.service';

export class AnalysisController {
  async create(req: Request, res: Response): Promise<void> {
    const { url } = req.body as { url: string };
    const analysis = await analysisService.create(url);
    res.status(StatusCodes.CREATED).json({ success: true, data: analysis });
  }

  async getById(req: Request, res: Response): Promise<void> {
    const analysis = await analysisService.getById(req.params['id'] ?? '');
    res.json({ success: true, data: analysis });
  }
}

export const analysisController = new AnalysisController();
