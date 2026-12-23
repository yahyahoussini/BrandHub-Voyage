// Serves the built browser applications: the agency app on every host except the console's,
// the console only on its own host. Unknown paths fall back to index.html (single-page apps).
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { loadConfig } from './config';
import { consoleGuard, requestHost } from './console';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function resolveInside(root: string, urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const target = path.resolve(root, `.${path.posix.normalize(`/${decoded}`)}`);
  if (target !== root && !target.startsWith(root + path.sep)) return null;
  return target;
}

async function sendFile(req: FastifyRequest, reply: FastifyReply, file: string, immutable: boolean): Promise<FastifyReply> {
  const stat = await fs.promises.stat(file);
  const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  reply.header('etag', etag);
  reply.header('cache-control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
  if (req.headers['if-none-match'] === etag) return reply.status(304).send();
  reply.header('content-type', MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
  reply.header('content-length', stat.size);
  return reply.send(fs.createReadStream(file));
}

export function installStatic(app: FastifyInstance): void {
  const config = loadConfig();
  app.setNotFoundHandler(async (req, reply) => {
    const urlPath = (req.raw.url ?? '/').split('?')[0] ?? '/';
    if (urlPath.startsWith('/api/') || urlPath.startsWith('/console-api/') || urlPath.startsWith('/os-api/') || (req.method !== 'GET' && req.method !== 'HEAD')) {
      return reply.status(404).send({ error: { code: 'not_found', message: 'Not found' } });
    }
    const isConsoleHost = config.consoleHost !== '' && requestHost(req) === config.consoleHost;
    // Without a configured console host (development), the console build is reachable under /console/.
    const devConsole = config.consoleHost === '' && (urlPath === '/console' || urlPath.startsWith('/console/'));
    let root = config.webDir;
    let relative = urlPath;
    if (isConsoleHost || devConsole) {
      try {
        consoleGuard(req);
      } catch {
        return reply.status(404).send({ error: { code: 'not_found', message: 'Not found' } });
      }
      root = config.consoleDir;
      if (devConsole) relative = urlPath.slice('/console'.length) || '/';
    }
    if (!fs.existsSync(root)) return reply.status(404).send({ error: { code: 'not_found', message: 'Not found' } });
    const candidate = resolveInside(root, relative);
    if (candidate) {
      try {
        const stat = await fs.promises.stat(candidate);
        if (stat.isFile()) return await sendFile(req, reply, candidate, relative.startsWith('/assets/'));
      } catch {
        /* fall through to the app shell */
      }
    }
    // A missing asset is a real 404; anything else is a route of the single-page app.
    if (path.extname(relative) !== '' && !relative.endsWith('.html')) return reply.status(404).send({ error: { code: 'not_found', message: 'Not found' } });
    const index = path.join(root, 'index.html');
    if (!fs.existsSync(index)) return reply.status(404).send({ error: { code: 'not_found', message: 'Not found' } });
    return sendFile(req, reply, index, false);
  });
}
