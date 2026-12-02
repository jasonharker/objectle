// The stage-authoring tool's local server: Vite serves the tool's pages, and
// three endpoints read and write the one content directory it was started on.
// Curator-only; it listens on localhost and is never deployed.
//   GET  /authoring/content       the Guess Vocabulary and what is already authored
//   GET  /authoring/model?noun=…  that noun's model file
//   POST /authoring/save          an authored object and its rendered assets (base64)
import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { present } from '@objectle/shared';
import { createServer, type Plugin, type ViteDevServer } from 'vite';
import { readAuthoringContent, saveAuthoredObject, type AuthoredObject } from './content-store.ts';

const root = fileURLToPath(new URL('..', import.meta.url));

export interface SaveRequest {
  object: AuthoredObject;
  /** Base64 of the Reveal Stage 1-5 images. */
  images: string[];
  /** Base64 of the Reveal Stage 6 model. */
  model: string;
}

async function body(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

function send(response: ServerResponse, status: number, value: unknown, type = 'application/json') {
  response.statusCode = status;
  response.setHeader('content-type', type);
  response.end(type === 'application/json' ? JSON.stringify(value) : (value as Buffer));
}

function contentEndpoints(contentDir: string): Plugin {
  return {
    name: 'objectle-authoring-content',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        void handle(request, response, next);
      });
    },
  };

  /** Answers the tool's own endpoints and passes every other request on; never rejects. */
  async function handle(request: IncomingMessage, response: ServerResponse, next: () => void) {
    const url = new URL(request.url ?? '/', 'http://localhost');
    try {
      if (request.method === 'GET' && url.pathname === '/authoring/content') {
        send(response, 200, await readAuthoringContent(contentDir));
        return;
      }
      if (request.method === 'GET' && url.pathname === '/authoring/model') {
        const { guessVocabulary } = await readAuthoringContent(contentDir);
        const entry = guessVocabulary.find(({ name }) => name === url.searchParams.get('noun'));
        if (entry === undefined) {
          send(response, 404, { error: 'not a Guess Vocabulary noun' });
          return;
        }
        // Only paths the Guess Vocabulary names, so nothing outside the content directory is served.
        send(response, 200, await readFile(join(contentDir, entry.model)), 'model/gltf-binary');
        return;
      }
      if (request.method === 'POST' && url.pathname === '/authoring/save') {
        // Any page the curator has open can POST here; only the tool's own page may save. Requiring
        // JSON also makes a cross-origin fetch need a preflight, which nothing here answers.
        const { origin, host } = request.headers;
        if (origin !== undefined && origin !== `http://${host}`) {
          send(response, 403, { error: 'saving is only allowed from the tool' });
          return;
        }
        if (!/^application\/json\b/.test(request.headers['content-type'] ?? '')) {
          send(response, 415, { error: 'a save must be sent as application/json' });
          return;
        }
        const { object, images, model } = JSON.parse(await body(request)) as SaveRequest;
        const problems = await saveAuthoredObject(contentDir, object, {
          images: images.map((image) => Buffer.from(image, 'base64')),
          model: Buffer.from(model, 'base64'),
        });
        send(response, 200, { problems });
        return;
      }
    } catch (error) {
      send(response, 500, { error: (error as Error).message });
      return;
    }
    next();
  }
}

/** Start the tool on `contentDir`; `port` 0 picks a free one. */
export async function startAuthoringServer(
  contentDir: string,
  port = 5174,
): Promise<{ url: string; server: ViteDevServer }> {
  const server = await createServer({
    root,
    configFile: false,
    logLevel: 'error',
    clearScreen: false,
    plugins: [contentEndpoints(contentDir)],
    server: { host: 'localhost', port, strictPort: port !== 0 },
    // Pre-bundling would reload the page part-way through a headless render; every dependency is ESM already.
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  await server.listen();
  const address = present(server.httpServer, "the dev server's HTTP server").address();
  const actual = typeof address === 'object' && address !== null ? address.port : port;
  return { url: `http://localhost:${actual}/`, server };
}
