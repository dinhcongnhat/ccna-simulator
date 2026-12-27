import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { gradeConsole } from './mixed';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ADAPTER_REVISION, PINNED_UPSTREAM_COMMIT, SAFETY_LIMITS } from '@ccna-sim/contracts';
import { evaluateSubmissionAuthoritatively } from './grader-service';
import { Turns } from './turns';

const PORT = Number(process.env.GRADER_PORT ?? 4190);
const HOST = process.env.GRADER_HOST ?? '127.0.0.1';
const SHARED_SECRET = process.env.GRADER_SHARED_SECRET ?? '';
const MAX_CONCURRENT = Number(process.env.GRADER_MAX_CONCURRENT ?? 4);
const MAX_BODY = SAFETY_LIMITS.MAX_IMPORT_BYTES * 1.5;
/** All requests together, those that wait included. */
const MAX_HELD = 256 * 1024 * 1024;
// When time runs out, a whole class submits in the same second: they wait for their turn. The API waits longer
// than this for an answer (HttpGraderClient).
const turns = new Turns(MAX_CONCURRENT, 300, 60_000);
let held = 0;

// Run candidate commands in a bounded worker. The grader image is a single ESM bundle.
if (!isMainThread && workerData?.kind === 'exam') {
  parentPort!.postMessage(gradeConsole(workerData.id, workerData.commands));
}

async function replay(id: string, commands: unknown) {
  const worker = new Worker(new URL(import.meta.url), {
    workerData: { kind: 'exam', id, commands },
    resourceLimits: { maxOldGenerationSizeMb: 192 },
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<unknown>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Simulation exceeded time limit')), 10000);
      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', () => reject(new Error('Simulation stopped')));
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

async function grade(req: IncomingMessage, res: ServerResponse, send: (status: number, body: unknown) => void) {
  const gone = new AbortController();
  res.once('close', () => gone.abort());
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    // Leaving the loop early must not close the connection: the answer still has to go out.
    for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
      size += chunk.length;
      held += chunk.length;
      if (size > MAX_BODY) return send(413, { ok: false, code: 'PAYLOAD_TOO_LARGE', message: 'Grader request exceeds max body size.' });
      if (held > MAX_HELD) return send(429, { ok: false, code: 'QUEUE_BUSY', message: 'Too much is waiting for the grader; retry shortly.' });
      chunks.push(chunk);
    }
    if (!(await turns.take(gone.signal))) return send(429, { ok: false, code: 'QUEUE_BUSY', message: 'The grader is busy; retry shortly.' });
    try {
      const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (typeof parsed.templateId === 'string' && parsed.templateId.startsWith('exam-') && parsed.templateVersion === 1) {
        return send(200, { ok: true, report: await replay(parsed.templateId, JSON.parse(parsed.snapshotJson)) });
      }
      const outcome = evaluateSubmissionAuthoritatively(parsed);
      send(outcome.ok ? 200 : 400, outcome);
    } finally {
      turns.done();
    }
  } catch (err) {
    send(400, { ok: false, code: 'MALFORMED_JSON', message: (err as Error).message });
  } finally {
    held -= size;
    req.resume();
  }
}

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
        inFlight: turns.running,
        waiting: turns.waiting,
        maxConcurrent: MAX_CONCURRENT,
      });
    }

    if (req.method === 'POST' && req.url === '/grade') {
      if (SHARED_SECRET && req.headers['x-grader-secret'] !== SHARED_SECRET) {
        return send(401, { ok: false, code: 'UNAUTHORIZED', message: 'Invalid grader secret.' });
      }
      void grade(req, res, send);
      return;
    }

    send(404, { ok: false, code: 'NOT_FOUND', message: 'Route not found.' });
  });
}

const isEntrypoint = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1]!)).href;
if (isMainThread && isEntrypoint) {
  const server = createGraderHttpServer();
  server.listen(PORT, HOST, () => {
    console.log(`[grader] Listening on http://${HOST}:${PORT} (engine ${PINNED_UPSTREAM_COMMIT.slice(0, 7)})`);
  });
}
