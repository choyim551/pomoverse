import { treaty } from '@elysiajs/eden';
import type { App } from '@pomoverse/api';

// Typed Eden Treaty client targeting the same-origin /api proxy.
const baseUrl = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173';

export const api = treaty<App>(baseUrl);
