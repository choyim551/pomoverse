import { auth } from './auth.ts';

type OpenApiOperation = Record<string, unknown> & { tags?: unknown };
type OpenApiPathItem = Record<string, OpenApiOperation>;

// Loads and normalizes Better Auth OpenAPI paths under /api/auth with the Auth tag.
async function loadAuthOpenApi() {
  const schema = await auth.api.generateOpenAPISchema();
  const paths: Record<string, OpenApiPathItem> = {};

  for (const [rawPath, pathItem] of Object.entries(schema.paths ?? {})) {
    const fullPath = `/api/auth${rawPath}`;
    const normalizedItem: OpenApiPathItem = {};

    for (const [method, operation] of Object.entries(pathItem as OpenApiPathItem)) {
      if (operation && typeof operation === 'object') {
        normalizedItem[method] = {
          ...operation,
          tags: ['Auth'],
        };
      }
    }

    paths[fullPath] = normalizedItem;
  }

  return {
    paths,
    schemas: (schema.components?.schemas ?? {}) as Record<string, Record<string, unknown>>,
  };
}

export const authOpenApi = await loadAuthOpenApi();
