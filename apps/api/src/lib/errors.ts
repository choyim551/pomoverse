import type { ApiErrorResponse } from '@pomoverse/shared';

// Structured application error mapped to the standard HTTP error envelope.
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

// Throws a 501 placeholder error for OpenAPI routes not yet implemented.
export function notImplemented(endpoint: string): never {
  throw new ApiError({
    status: 501,
    code: 'NOT_IMPLEMENTED',
    message: `${endpoint} is specified in OpenAPI but not implemented yet.`,
  });
}

// Formats API errors into the standard { error: { code, message, requestId, fields? } } payload.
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
