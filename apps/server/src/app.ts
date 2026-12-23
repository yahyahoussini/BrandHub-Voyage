// Builds the HTTP server: /api (agencies), /console-api (BrandHub back office), and the two browser apps.
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { registerAuthRoutes } from './core/auth-routes';
import { loadConfig } from './core/config';
import { consoleGuard, registerConsoleAuthRoutes, requestHost } from './core/console';
import { withOwner } from './core/db';
import { notFound } from './core/errors';
import { installErrorHandler } from './core/http';
import { installStatic } from './core/static';
import { consoleModule, modules, osBridgeModule } from './modules';

export async function buildApp(): Promise<FastifyInstance> {
  const config = loadConfig();
  // A hop count becomes "trust the first n hops", which is what Fastify does with a number (its types omit it).
  const hops = config.trustProxy;
  const trustProxy: FastifyServerOptions['trustProxy'] = typeof hops === 'number' ? (_address: string, hop: number) => hop < hops : hops;
  const app = fastify({
    logger: config.logLevel === 'silent' ? false : { level: config.logLevel, redact: ['req.headers.cookie', 'req.headers.authorization'] },
    trustProxy,
    bodyLimit: 2 * 1024 * 1024,
  });

  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
    crossOriginEmbedderPolicy: false,
    hsts: config.env === 'production',
  });
  installErrorHandler(app);

  // Uploaded files arrive as the raw request body. The route that accepts them sets its own size limit.
  app.addContentTypeParser(['application/octet-stream', 'application/pdf', 'image/jpeg', 'image/png', 'image/webp'], { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

  app.get('/healthz', async () => {
    await withOwner((db) => db.query('SELECT 1'));
    return { ok: true };
  });

  // Agencies' API. Not served on the console's host.
  await app.register(
    async (api) => {
      api.addHook('onRequest', async (req) => {
        if (config.consoleHost && requestHost(req) === config.consoleHost) throw notFound('Page');
      });
      // Answers are per user: never cached by a proxy or the browser.
      api.addHook('onSend', async (_req, reply) => {
        reply.header('cache-control', 'no-store');
      });
      registerAuthRoutes(api);
      for (const mod of modules) await api.register(mod);
    },
    { prefix: '/api' },
  );

  // BrandHub's back office API. Only on the console's host and, when configured, only from allowed addresses.
  await app.register(
    async (capi) => {
      capi.addHook('onRequest', async (req) => consoleGuard(req));
      capi.addHook('onSend', async (_req, reply) => {
        reply.header('cache-control', 'no-store');
      });
      registerConsoleAuthRoutes(capi);
      await capi.register(consoleModule);
    },
    { prefix: '/console-api' },
  );

  // The one back office for every BrandHub product, server to server. Without its key this address does not exist.
  if (config.osBridgeKey) await app.register(osBridgeModule, { prefix: '/os-api/v1' });

  installStatic(app);
  return app;
}
