import { AppError } from './AppError';

export class ExternalServiceError extends AppError {
  readonly statusCode = 502;
  readonly errorCode = 'EXTERNAL_SERVICE_ERROR';
  readonly service: string;

  constructor(service: string, message: string, options?: { cause?: Error }) {
    super(`${service}: ${message}`, options);
    this.service = service;
  }
}
