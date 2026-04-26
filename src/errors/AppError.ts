export abstract class AppError extends Error {
  abstract readonly statusCode: number;
  abstract readonly errorCode: string;
  readonly isOperational = true;
  readonly timestamp: string;
  readonly requestId?: string;

  constructor(message: string, options?: { cause?: Error; requestId?: string }) {
    super(message);
    this.name = this.constructor.name;
    this.timestamp = new Date().toISOString();
    if (options?.cause) this.cause = options.cause;
    if (options?.requestId) this.requestId = options.requestId;
    Error.captureStackTrace(this, this.constructor);
  }
}
