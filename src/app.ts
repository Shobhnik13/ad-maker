import path from 'path';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { config } from './config/index';
import { requestId } from './middleware/requestId';
import { requestLogger } from './middleware/requestLogger';
import { errorHandler } from './middleware/errorHandler';

import analysisRouter from './modules/analysis/analysis.routes';
import adsRouter from './modules/ads/ads.routes';
import campaignsRouter from './modules/campaigns/campaigns.routes';
import metricsRouter from './modules/metrics/metrics.routes';
import launchRouter, { launchesRouter } from './modules/launch/launch.routes';
import brandAdsRouter from './routes/brand-ads.routes';

export function createApp(): express.Application {
  const app = express();

  app.use(requestId);
  app.use(requestLogger);

  app.use(
    helmet({
      contentSecurityPolicy: true,
      hsts: { maxAge: 31536000, includeSubDomains: true },
    })
  );

  app.use(
    cors({
      origin: config.cors.allowedOrigins,
      methods: ['GET', 'POST', 'PATCH', 'DELETE'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      credentials: true,
    })
  );

  app.use(express.json({ limit: '50mb' }));
  app.use('/generated', (_req, res, next) => {
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    next();
  }, express.static(path.join(process.cwd(), 'public', 'generated')));
  // app.use(globalRateLimiter);

  app.get('/health', (_req, res) => {
    res.json({ success: true, data: { status: 'ok', timestamp: new Date().toISOString() } });
  });

  app.use('/api/v1/launch', launchRouter);
  app.use('/api/v1/launches', launchesRouter);
  app.use('/api/v1/analysis', analysisRouter);
  app.use('/api/v1/ads', adsRouter);
  app.use('/api/v1/campaigns', campaignsRouter);
  app.use('/api/v1/metrics', metricsRouter);
  app.use('/api/brand-ads', brandAdsRouter);

  app.use((_req, res) => {
    res.status(404).json({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Route not found' },
    });
  });

  app.use(errorHandler);

  return app;
}
