import path from 'node:path';
import { createApp } from '../app.ts';

const app = createApp();
const response = await app.handle(new Request('http://localhost/api/docs/json'));

if (!response.ok) {
  throw new Error(`Failed to fetch OpenAPI JSON: ${response.status}`);
}

const spec = await response.json();
const yamlContent = Bun.YAML.stringify(spec, null, 2);
const outputPath = path.resolve(import.meta.dir, '../../../../docs/openapi.yaml');

await Bun.write(outputPath, `${yamlContent}\n`);
console.log(`Wrote OpenAPI spec to ${outputPath}`);
