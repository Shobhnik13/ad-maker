export interface SuccessResponse<T> {
  success: true;
  data: T;
}

export interface ErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: FieldError[];
    requestId: string;
    timestamp: string;
  };
}

export interface FieldError {
  field: string;
  message: string;
}

export interface PaginatedResponse<T> {
  success: true;
  data: T[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    hasMore: boolean;
  };
}

export type ApiResponse<T> = SuccessResponse<T> | ErrorResponse;
