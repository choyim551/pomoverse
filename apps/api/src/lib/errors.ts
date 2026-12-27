import type { ApiErrorResponse } from '@pomoverse/shared';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields?: Record<string, string>;

  constructor(options: {
    status: number;
    code: string;
    message: string;
    fields?: Record<string, string>;
  }) {
    super(options.message);
    this.name = 'ApiError';
    this.status = options.status;
    this.code = options.code;
    this.fields = options.fields;
  }
}

export function buildErrorResponse(
  code: string,
  message: string,
  requestId: string,
  fields?: Record<string, string>,
): ApiErrorResponse {
  return {
    error: {
      code,
      message,
      requestId,
      ...(fields ? { fields } : {}),
    },
  };
}
