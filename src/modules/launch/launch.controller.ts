import type { Request, Response } from 'express';
import { StatusCodes } from 'http-status-codes';
import { v4 as uuidv4 } from 'uuid';
import { launchService } from './launch.service';
import { launchRepository } from '../../repositories/launch.repository';
import { metaInsightsService } from '../../services/meta/meta.insights.service';
import { imageQueue } from '../../queues/image.queue';
import { videoQueue } from '../../queues/video.queue';
import { NotFoundError } from '../../errors/NotFoundError';
import type { LaunchInput } from './launch.schema';

function resolveUrls(urls: string[], baseUrl: string): string[] {
  return urls.map((u) => (u.startsWith('/') ? `${baseUrl}${u}` : u));
}

export class LaunchController {
  async launch(req: Request, res: Response): Promise<void> {
    const result = await launchService.launch(req.body as LaunchInput);
    res.status(StatusCodes.ACCEPTED).json({ success: true, data: result });
  }

  async getStatus(req: Request, res: Response): Promise<void> {
    const adId = req.params['id'] ?? '';
    const launch = await launchRepository.findByAdId(adId);
    if (!launch) throw new NotFoundError('Launch', adId);

    const baseUrl = `${req.protocol}://${req.get('host')}`;
    const { steps } = launch;

    const imageUrls =
      steps.image?.status === 'COMPLETED'
        ? resolveUrls(steps.image.urls ?? [], baseUrl)
        : [];
    const videoUrl =
      steps.video?.status === 'COMPLETED' && steps.video.url
        ? resolveUrls([steps.video.url], baseUrl)[0]
        : undefined;

    res.json({
      success: true,
      data: {
        adId,
        analysis: { status: steps.analysis.status },
        image: steps.image
          ? { status: steps.image.status, urls: imageUrls }
          : null,
        video: steps.video
          ? { status: steps.video.status, urls: videoUrl ? [videoUrl] : [] }
          : null,
        campaign: { status: steps.campaign.status },
      },
    });
  }

  async listStatuses(req: Request, res: Response): Promise<void> {
    const userId = (req.query['userId'] as string) || undefined;
    const statuses = await launchRepository.findAllStatuses(userId);
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    const resolved = statuses.map((s) => {
      const item = s as Record<string, unknown>;
      if (Array.isArray(item.imageUrls)) {
        item.imageUrls = (item.imageUrls as string[]).map((u) =>
          u.startsWith('/') ? `${baseUrl}${u}` : u
        );
      }
      if (typeof item.videoUrl === 'string' && item.videoUrl.startsWith('/')) {
        item.videoUrl = `${baseUrl}${item.videoUrl}`;
      }
      return item;
    });
    res.json({ success: true, data: resolved });
  }

  async listLaunches(req: Request, res: Response): Promise<void> {
    const userId = (req.query['userId'] as string) || undefined;
    const launches = await launchRepository.findAll(userId);
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    for (const launch of launches) {
      if (launch.steps?.image?.urls) {
        launch.steps.image.urls = resolveUrls(launch.steps.image.urls, baseUrl);
      }
      if (launch.steps?.video?.url) {
        launch.steps.video.url = resolveUrls([launch.steps.video.url], baseUrl)[0];
      }
    }
    res.json({ success: true, data: launches });
  }

  async getLaunch(req: Request, res: Response): Promise<void> {
    const id = req.params['id'] ?? '';
    const launch = await launchRepository.findByAdId(id);
    if (!launch) throw new NotFoundError('Launch', id);

    const baseUrl = `${req.protocol}://${req.get('host')}`;

    // Resolve image URLs inline
    if (launch.steps?.image?.urls) {
      launch.steps.image.urls = resolveUrls(launch.steps.image.urls, baseUrl);
    }
    if (launch.steps?.video?.url) {
      launch.steps.video.url = resolveUrls([launch.steps.video.url], baseUrl)[0];
    }

    res.json({ success: true, data: launch });
  }

  async getAnalytics(req: Request, res: Response): Promise<void> {
    const id = req.params['id'] ?? '';
    const launch = await launchRepository.findByAdId(id);
    if (!launch) throw new NotFoundError('Launch', id);

    const metaCampaignId = launch.metaIds?.metaCampaignId;
    if (!metaCampaignId) {
      res.json({ success: true, data: { available: false } });
      return;
    }

    const until = new Date().toISOString().slice(0, 10);
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const insights = await metaInsightsService.getCampaignInsights(metaCampaignId, since, until);

    const totals = insights.reduce(
      (acc, row) => ({
        impressions: acc.impressions + row.impressions,
        clicks: acc.clicks + row.clicks,
        spend: acc.spend + row.spend,
      }),
      { impressions: 0, clicks: 0, spend: 0 }
    );

    const ctr = totals.impressions > 0 ? (totals.clicks / totals.impressions) * 100 : 0;
    const cpc = totals.clicks > 0 ? totals.spend / totals.clicks : 0;
    const cpm = totals.impressions > 0 ? (totals.spend / totals.impressions) * 1000 : 0;

    res.json({
      success: true,
      data: {
        available: true,
        impressions: totals.impressions,
        clicks: totals.clicks,
        spend: totals.spend.toFixed(2),
        ctr: ctr.toFixed(2),
        cpc: cpc.toFixed(2),
        cpm: cpm.toFixed(2),
      },
    });
  }

  async generate(req: Request, res: Response): Promise<void> {
    const id = req.params['id'] ?? '';
    const launch = await launchRepository.findByAdId(id);
    if (!launch) throw new NotFoundError('Launch', id);

    if (launch.generationStatus !== 'AWAITING_PROMPT') {
      res.status(StatusCodes.BAD_REQUEST).json({
        success: false,
        error: `Cannot generate: status is ${launch.generationStatus ?? 'PENDING'}`,
      });
      return;
    }

    const { imagePrompt, videoPrompt } = req.body as { imagePrompt?: string; videoPrompt?: string };
    const finalImagePrompt = imagePrompt ?? launch.generatedImagePrompt ?? '';
    const finalVideoPrompt = videoPrompt ?? launch.generatedVideoPrompt ?? '';

    await launchRepository.saveFinalPromptsAndStart(id, finalImagePrompt, finalVideoPrompt);

    const brandContext = launch.brandContext as import('../../types/jobs').BrandContext;
    const adCopy = launch.adCopy;
    const formats = launch.formats;

    const includesImage = formats.includes('SINGLE_IMAGE');
    const includesVideo = formats.includes('VIDEO');

    if (includesImage && adCopy) {
      const chainVideo = includesVideo;
      const videoAdCopy = { format: 'VIDEO' as const, ...adCopy, ctas: adCopy.ctas as import('../../types/models').AdCopy['ctas'] };
      await imageQueue.add(
        'generate-image',
        {
          adId: id,
          analysisId: id,
          adCopy: { format: 'SINGLE_IMAGE', ...adCopy, ctas: adCopy.ctas as import('../../types/models').AdCopy['ctas'] },
          brandContext,
          finalPrompt: finalImagePrompt,
          imageOptions: { width: 1024, height: 1536, numImages: 3, guidanceScale: 3.5 },
          chainVideo,
          videoJobData: chainVideo ? { adCopy: videoAdCopy, finalPrompt: finalVideoPrompt, videoOptions: { duration: 10, aspectRatio: '9:16' } } : undefined,
        },
        { jobId: uuidv4() }
      );
      await launchRepository.updateStep(id, 'image', { status: 'PENDING' });
    }

    if (includesVideo && !includesImage && adCopy) {
      // Video-only — T2V directly
      await videoQueue.add(
        'generate-video',
        {
          adId: id,
          analysisId: id,
          adCopy: { format: 'VIDEO', ...adCopy, ctas: adCopy.ctas as import('../../types/models').AdCopy['ctas'] },
          brandContext,
          finalPrompt: finalVideoPrompt,
          videoOptions: { duration: 10, aspectRatio: '9:16' },
        },
        { jobId: uuidv4() }
      );
      await launchRepository.updateStep(id, 'video', { status: 'PENDING' });
    }

    res.json({ success: true });
  }
}

export const launchController = new LaunchController();
