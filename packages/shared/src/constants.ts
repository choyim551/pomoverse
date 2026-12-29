// Shared application constants and standard API error envelope types.
export const APP_NAME = 'Pomoverse';

export interface ApiErrorBody {
  code: string;
  message: string;
  requestId: string;
  fields?: Record<string, string>;
}

export interface ApiErrorResponse {
  error: ApiErrorBody;
}
