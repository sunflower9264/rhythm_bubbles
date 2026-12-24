import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROJECT_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PUBLIC_ROOT = join(PROJECT_ROOT, 'public');
const DIST_ROOT = join(PROJECT_ROOT, 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.wav': 'audio/wav',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

let host = '0.0.0.0';
let port;
let dist = false;

const args = process.argv.slice(2);
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index];
  if (arg === '--dist') {
    dist = true;
  } else if (arg === '--port') {
    port = parsePort(args[++index]);
  } else if (arg.startsWith('--port=')) {
    port = parsePort(arg.slice('--port='.length));
  } else if (arg === '--host') {
    if (!args[index + 1]) throw new Error('Missing value for --host');
    host = args[++index];
  } else if (arg.startsWith('--host=')) {
    host = arg.slice('--host='.length);
    if (!host) throw new Error('Missing value for --host');
  } else {
    throw new Error(`Unknown argument: ${arg}`);
  }
}

function parsePort(value) {
  if (!value || !/^\d+$/.test(value)) throw new Error(`Invalid port: ${value ?? ''}`);
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) throw new Error(`Invalid port: ${value}`);
  return parsed;
}
const listenPort = port ?? (dist ? 4173 : 5173);

function isPublicAsset(pathname) {
  return pathname === '/manifest.webmanifest'
    || pathname === '/sw.js'
    || pathname.startsWith('/art/')
    || pathname.startsWith('/audio/');
}

function isDevAsset(pathname) {
  return pathname === '/index.html' || pathname.startsWith('/src/') || isPublicAsset(pathname);
}

async function resolveFile(requestUrl) {
  let rawPathname;
  try {
    rawPathname = new URL(requestUrl, 'http://localhost').pathname;
  } catch {
    return null;
  }
  let pathname;
  try {
    pathname = decodeURIComponent(rawPathname);
  } catch {
    return null;
  }
  if (pathname.includes('\0')) return null;
  if (pathname.split('/').some((segment) => segment === '..')) return null;
  if (pathname === '/') pathname = '/index.html';

  if (!dist && !isDevAsset(pathname)) return null;
  const baseRoot = dist ? DIST_ROOT : isPublicAsset(pathname) ? PUBLIC_ROOT : PROJECT_ROOT;
  const relativePath = pathname.replace(/^\/+/, '');
  let filePath = resolve(baseRoot, relativePath);
  if (filePath !== baseRoot && !filePath.startsWith(baseRoot + sep)) return null;

  try {
    const info = await stat(filePath);
    if (info.isDirectory()) {
      filePath = join(filePath, 'index.html');
      const indexInfo = await stat(filePath);
      return indexInfo.isFile() ? filePath : null;
    }
    return info.isFile() ? filePath : null;
  } catch {
    return null;
  }
}

const server = createServer(async (request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Method Not Allowed');
    return;
  }
  let filePath;
  try {
    filePath = await resolveFile(request.url ?? '/');
  } catch {
    response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Bad Request');
    return;
  }
  if (!filePath) {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Not Found');
    return;
  }
  const contentType = MIME_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
  response.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-cache' });
  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  createReadStream(filePath)
    .on('error', () => response.destroy())
    .pipe(response);
});

server.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});

server.listen(listenPort, host, () => {
  const mode = dist ? 'preview' : 'dev';
  console.log(`Rhythm Bubbles ${mode} server listening on http://${host}:${listenPort}`);
});