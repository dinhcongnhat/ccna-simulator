import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ADAPTER_REVISION, PINNED_UPSTREAM_COMMIT, SAFETY_LIMITS } from '@ccna-sim/contracts';
import { evaluateSubmissionAuthoritatively } from './grader-service';

const PORT = Number(process.env.GRADER_PORT ?? 4190);
const HOST = process.env.GRADER_HOST ?? '127.0.0.1';
const SHARED_SECRET = process.env.GRADER_SHARED_SECRET ?? '';
const MAX_CONCURRENT = Number(process.env.GRADER_MAX_CONCURRENT ?? 4);

let inFlight = 0;

export function createGraderHttpServer() {
  return createServer((req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    };

    if (req.method === 'GET' && req.url === '/health') {
      return send(200, {
        status: 'ok',
        engineCommit: PINNED_UPSTREAM_COMMIT,
        adapterRevision: ADAPTER_REVISION,
        inFlight,
        maxConcurrent: MAX_CONCURRENT,
      });
    }

    if (req.method === 'POST' && req.url === '/grade') {
      if (SHARED_SECRET && req.headers['x-grader-secret'] !== SHARED_SECRET) {
        return send(401, { ok: false, code: 'UNAUTHORIZED', message: 'Invalid grader secret.' });
      }
      if (inFlight >= MAX_CONCURRENT) {
        return send(429, { ok: false, code: 'QUEUE_BUSY', message: 'Grader concurrency budget reached; retry shortly.' });
      }

      inFlight++;
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let aborted = false;

      req.on('data', (chunk: Buffer) => {
        totalBytes += chunk.length;
        if (totalBytes > SAFETY_LIMITS.MAX_IMPORT_BYTES + 65_536) {
          aborted = true;
          inFlight--;
          send(413, { ok: false, code: 'PAYLOAD_TOO_LARGE', message: 'Grader request exceeds max body size.' });
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });

      req.on('end', () => {
        if (aborted) return;
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          const outcome = evaluateSubmissionAuthoritatively(parsed);
          send(outcome.ok ? 200 : 400, outcome);
        } catch (err) {
          send(400, { ok: false, code: 'MALFORMED_JSON', message: (err as Error).message });
        } finally {
          inFlight--;
        }
      });

      req.on('error', () => {
        if (!aborted) inFlight--;
      });
      return;
    }

    send(404, { ok: false, code: 'NOT_FOUND', message: 'Route not found.' });
  });
}

const isEntrypoint = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1]!)).href;
if (isEntrypoint) {
  const server = createGraderHttpServer();
  server.listen(PORT, HOST, () => {
    console.log(`[grader] Listening on http://${HOST}:${PORT} (engine ${PINNED_UPSTREAM_COMMIT.slice(0, 7)})`);
  });
}
