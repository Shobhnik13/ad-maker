import type { Request, Response } from 'express';
import { StatusCodes } from 'http-status-codes';
import { launchService } from './launch.service';
import { cacheService } from '../../services/cache/cache.service';
import { NotFoundError } from '../../errors/NotFoundError';
import type { LaunchInput } from './launch.schema';

export class LaunchController {
  async launch(req: Request, res: Response): Promise<void> {
    const result = await launchService.launch(req.body as LaunchInput);
    res.status(StatusCodes.ACCEPTED).json({ success: true, data: result });
  }

  async getStatus(req: Request, res: Response): Promise<void> {
    const adId = req.params['id'] ?? '';
    const ad = await cacheService.hgetall(`ad:${adId}`);
    if (!ad) throw new NotFoundError('Ad', adId);

    const formats = (ad['formats'] ?? '').split(',').filter(Boolean);
    const hasImage = formats.includes('SINGLE_IMAGE');
    const hasVideo = formats.includes('VIDEO');
    const campaignId = ad['campaignId'] ?? null;

    const imageStatus = ad['imageStatus'] ?? 'PENDING';
    const videoStatus = ad['videoStatus'] ?? 'PENDING';

    let campaignStatus = 'PENDING';
    if (campaignId) {
      const campaign = await cacheService.hgetall(`campaign:${campaignId}`);
      campaignStatus = campaign?.['publishStatus'] ?? 'PENDING';
    }

    const baseUrl = `${req.protocol}://${req.get('host')}`;

    const resolveUrls = (raw: string | undefined): string[] => {
      if (!raw) return [];
      return raw.split(',').map((u) => u.trim()).filter(Boolean).map((u) =>
        u.startsWith('/') ? `${baseUrl}${u}` : u
      );
    };

    const imageUrls = imageStatus === 'COMPLETED'
      ? resolveUrls(ad['imageUrls'] ?? ad['selectedImageUrl'])
      : [];
    const videoUrls = videoStatus === 'COMPLETED'
      ? resolveUrls(ad['videoUrls'] ?? ad['selectedVideoUrl'])
      : [];

    const response = {
      adId,
      analysis: { status: ad['analysisStatus'] ?? 'PENDING' },
      image: hasImage
        ? { status: imageStatus, urls: imageUrls }
        : null,
      video: hasVideo
        ? { status: videoStatus, urls: videoUrls }
        : null,
      campaign: { status: campaignStatus },
    };

    res.json({ success: true, data: response });
  }
}

export const launchController = new LaunchController();
