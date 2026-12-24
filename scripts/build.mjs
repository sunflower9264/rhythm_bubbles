import { cp, mkdir, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROJECT_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DIST_ROOT = resolve(PROJECT_ROOT, 'dist');
const PUBLIC_ROOT = resolve(PROJECT_ROOT, 'public');

await rm(DIST_ROOT, { recursive: true, force: true });
await mkdir(DIST_ROOT, { recursive: true });

await cp(resolve(PROJECT_ROOT, 'index.html'), resolve(DIST_ROOT, 'index.html'));
await cp(resolve(PROJECT_ROOT, 'src'), resolve(DIST_ROOT, 'src'), {
  recursive: true,
  filter: (source) => !source.endsWith('.test.js'),
});

for (const entry of await readdir(PUBLIC_ROOT, { withFileTypes: true })) {
  await cp(join(PUBLIC_ROOT, entry.name), join(DIST_ROOT, entry.name), { recursive: true });
}

console.log('Built dist/');