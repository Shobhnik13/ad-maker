import type { Request, Response } from 'express';
import { metricsService } from './metrics.service';

export class MetricsController {
  async getCampaignMetrics(req: Request, res: Response): Promise<void> {
    const { since, until } = req.query as { since: string; until: string };
    const metrics = await metricsService.getCampaignMetrics(
      req.params['id'] ?? '',
      since,
      until
    );
    res.json({ success: true, data: metrics });
  }

  async getAdMetrics(req: Request, res: Response): Promise<void> {
    const { since, until } = req.query as { since: string; until: string };
    const metrics = await metricsService.getAdMetrics(
      req.params['adId'] ?? '',
      since,
      until
    );
    res.json({ success: true, data: metrics });
  }

  async getSummary(req: Request, res: Response): Promise<void> {
    const { since, until } = req.query as { since: string; until: string };
    const summary = await metricsService.getSummary(since, until);
    res.json({ success: true, data: summary });
  }
}

export const metricsController = new MetricsController();
