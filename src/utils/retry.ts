import { logger } from '../config/logger';

interface RetryOptions {
  attempts: number;
  initialDelayMs: number;
  factor?: number;
  onRetry?: (attempt: number, err: unknown) => void;
}

export async function withRetry<T>(fn: () => Promise<T>, options: RetryOptions): Promise<T> {
  const { attempts, initialDelayMs, factor = 2 } = options;
  let lastErr: unknown;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt === attempts) break;

      const delay = initialDelayMs * Math.pow(factor, attempt - 1);
      options.onRetry?.(attempt, err);
      logger.warn('Retrying after error', { attempt, delay, err: err instanceof Error ? err.message : err });
      await new Promise((r) => setTimeout(r, delay));
    }
  }

  throw lastErr;
}
