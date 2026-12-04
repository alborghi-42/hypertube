import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import express from 'express';
import { join } from 'node:path';

const browserDistFolder = join(import.meta.dirname, '../browser');

// Public path prefix, matching the --base-href the browser app was built with.
const basePath = (process.env['BASE_PATH'] || '').replace(/\/+$/, '');

/**
 * Hosts the SSR engine renders for (Angular rejects any other Host / X-Forwarded-Host, against
 * SSRF): local development plus the public origin. NG_ALLOWED_HOSTS, when set, replaces this list.
 */
function allowedHosts(): string[] {
  const hosts = ['localhost', '127.0.0.1'];
  const publicUrl = process.env['PUBLIC_URL'];
  if (publicUrl && URL.canParse(publicUrl)) {
    hosts.push(new URL(publicUrl).hostname);
  }
  return hosts;
}

const app = express();
// Requests come through the Go backend and the 42 portal, which set X-Forwarded-*.
const angularApp = new AngularNodeAppEngine({
  allowedHosts: allowedHosts(),
  trustProxyHeaders: [
    'x-forwarded-for',
    'x-forwarded-host',
    'x-forwarded-port',
    'x-forwarded-proto',
    'x-forwarded-server',
    'x-forwarded-prefix',
  ],
});

/**
 * Example Express Rest API endpoints can be defined here.
 * Uncomment and define endpoints as necessary.
 *
 * Example:
 * ```ts
 * app.get('/api/{*splat}', (req, res) => {
 *   // Handle API request
 * });
 * ```
 */

/**
 * Serve static files from /browser
 */
app.use(
  basePath || '/',
  express.static(browserDistFolder, {
    maxAge: '1y',
    index: false,
    redirect: false,
  }),
);

/**
 * Handle all other requests by rendering the Angular application.
 */
app.use((req, res, next) => {
  angularApp
    .handle(req)
    .then((response) => (response ? writeResponseToNodeResponse(response, res) : next()))
    .catch(next);
});

/**
 * Start the server if this module is the main entry point, or it is ran via PM2.
 * Listens on SSR_PORT (not PORT: in the combined container image PORT belongs
 * to the Go entrypoint that reverse-proxies to this server), default 4000.
 */
if (isMainModule(import.meta.url) || process.env['pm_id']) {
  const port = process.env['SSR_PORT'] || 4000;
  app.listen(port, (error) => {
    if (error) {
      throw error;
    }

    console.log(`Node Express server listening on http://localhost:${port}`);
  });
}

/**
 * Request handler used by the Angular CLI (for dev-server and during build) or Firebase Cloud Functions.
 */
export const reqHandler = createNodeRequestHandler(app);
