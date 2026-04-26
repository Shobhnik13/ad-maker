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

  async recover(req: Request, res: Response): Promise<void> {
    const { falRequestId, type } = req.body as { falRequestId: string; type: 'image' | 'video' };
    await adsService.recoverFromFal(req.params['id'] ?? '', falRequestId, type);
    res.json({ success: true, message: 'Recovered successfully' });
  }

  async preview(req: Request, res: Response): Promise<void> {
    const ad = await adsService.getById(req.params['id'] ?? '');
    const { adCopy, selectedImageUrl, selectedVideoUrl, status } = ad;

    const imageHtml = selectedImageUrl
      ? `<img src="${selectedImageUrl}" style="max-width:100%;border-radius:12px;box-shadow:0 4px 24px rgba(0,0,0,0.15)"/>`
      : `<div class="placeholder">Image not ready yet (status: ${status})</div>`;

    const videoHtml = selectedVideoUrl
      ? `<video controls autoplay loop style="max-width:100%;border-radius:12px;box-shadow:0 4px 24px rgba(0,0,0,0.15)"><source src="${selectedVideoUrl}" type="video/mp4"/></video>`
      : `<div class="placeholder">Video not ready yet (status: ${status})</div>`;

    const headlinesHtml = adCopy.headlines
      .map((h) => `<span class="pill">${h}</span>`)
      .join('');

    const descriptionsHtml = adCopy.descriptions
      .map((d) => `<p class="desc">${d}</p>`)
      .join('');

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <title>Ad Preview</title>
  <style>
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#0f0f0f;color:#fff;min-height:100vh;padding:40px 20px}
    .container{max-width:960px;margin:0 auto}
    h1{font-size:13px;text-transform:uppercase;letter-spacing:2px;color:#666;margin-bottom:32px}
    .status{display:inline-block;padding:4px 12px;border-radius:20px;font-size:12px;font-weight:600;margin-bottom:32px;background:${status === 'COMPLETED' ? '#1a3a1a' : '#3a2a0a'};color:${status === 'COMPLETED' ? '#4ade80' : '#fbbf24'}}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:32px;margin-bottom:40px}
    @media(max-width:640px){.grid{grid-template-columns:1fr}}
    .card{background:#1a1a1a;border-radius:16px;overflow:hidden}
    .card-label{font-size:11px;text-transform:uppercase;letter-spacing:1.5px;color:#555;padding:16px 20px 0}
    .card-inner{padding:20px}
    .placeholder{padding:80px 20px;text-align:center;color:#444;font-size:14px;border:2px dashed #2a2a2a;border-radius:8px}
    .copy{background:#1a1a1a;border-radius:16px;padding:24px;margin-bottom:32px}
    .copy h2{font-size:13px;text-transform:uppercase;letter-spacing:1.5px;color:#555;margin-bottom:16px}
    .pill{display:inline-block;background:#2a2a2a;border-radius:20px;padding:6px 14px;font-size:13px;font-weight:600;margin:4px}
    .desc{color:#aaa;font-size:14px;line-height:1.6;margin-top:10px}
    .hashtags{margin-top:16px;color:#5b6af0;font-size:13px}
    .urls{background:#1a1a1a;border-radius:16px;padding:24px}
    .urls h2{font-size:13px;text-transform:uppercase;letter-spacing:1.5px;color:#555;margin-bottom:16px}
    .url-row{display:flex;align-items:center;gap:12px;margin-bottom:12px}
    .url-label{font-size:11px;color:#555;min-width:40px}
    .url-link{color:#5b6af0;font-size:12px;word-break:break-all;text-decoration:none}
    .url-link:hover{text-decoration:underline}
  </style>
</head>
<body>
<div class="container">
  <h1>Ad Preview</h1>
  <div class="status">${status}</div>

  <div class="grid">
    <div class="card">
      <div class="card-label">Image Ad</div>
      <div class="card-inner">${imageHtml}</div>
    </div>
    <div class="card">
      <div class="card-label">Video Ad</div>
      <div class="card-inner">${videoHtml}</div>
    </div>
  </div>

  <div class="copy">
    <h2>Ad Copy</h2>
    <div>${headlinesHtml}</div>
    ${descriptionsHtml}
    <div class="hashtags">${adCopy.hashtags.join(' ')}</div>
  </div>

  ${selectedImageUrl || selectedVideoUrl ? `
  <div class="urls">
    <h2>Direct URLs</h2>
    ${selectedImageUrl ? `<div class="url-row"><span class="url-label">Image</span><a class="url-link" href="${selectedImageUrl}" target="_blank">${selectedImageUrl}</a></div>` : ''}
    ${selectedVideoUrl ? `<div class="url-row"><span class="url-label">Video</span><a class="url-link" href="${selectedVideoUrl}" target="_blank">${selectedVideoUrl}</a></div>` : ''}
  </div>` : ''}
</div>
</body>
</html>`;

    res.setHeader('Content-Type', 'text/html');
    res.send(html);
  }
}

export const adsController = new AdsController();
