import { AppError } from './AppError';
import type { FieldError } from '../types/api';

export class ValidationError extends AppError {
  readonly statusCode = 400;
  readonly errorCode = 'VALIDATION_ERROR';
  readonly details: FieldError[];

  constructor(message: string, details: FieldError[] = []) {
    super(message);
    this.details = details;
  }
}
