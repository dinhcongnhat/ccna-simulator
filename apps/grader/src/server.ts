import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { gradeConsole } from './mixed';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ADAPTER_REVISION, PINNED_UPSTREAM_COMMIT, SAFETY_LIMITS } from '@ccna-sim/contracts';
import { startFresh } from '@ccna-sim/engine';
import { LabSessionRuntime } from '@ccna-sim/lab-runtime';
import { evaluateSubmissionAuthoritatively } from './grader-service';
import { Pool } from './pool';
import { Turns } from './turns';

const PORT = Number(process.env.GRADER_PORT ?? 4190);
const HOST = process.env.GRADER_HOST ?? '127.0.0.1';
const SHARED_SECRET = process.env.GRADER_SHARED_SECRET ?? '';
/** Two thirds of the processors without a setting: a larger machine grades more, and the pages keep the rest. */
const MAX_CONCURRENT = Number(process.env.GRADER_MAX_CONCURRENT) || Math.max(2, Math.floor((availableParallelism() * 2) / 3));
const MAX_BODY = SAFETY_LIMITS.MAX_IMPORT_BYTES * 1.5;
/** All requests together, those that wait included. */
const MAX_HELD = 256 * 1024 * 1024;

interface Answer {
  status: number;
  body: string;
}

/** Exams bring the commands that were typed, labs a snapshot of the network. */
export function gradeJob(text: string): Answer {
  const answer = (status: number, body: unknown) => ({ status, body: JSON.stringify(body) });
  startFresh();
  const job = JSON.parse(text);
  if (typeof job.templateId === 'string' && job.templateId.startsWith('exam-') && job.templateVersion === 1)
    return answer(200, { ok: true, report: gradeConsole(job.templateId, JSON.parse(job.snapshotJson)) });
  const outcome = evaluateSubmissionAuthoritatively(job);
  return answer(outcome.ok ? 200 : 400, outcome);
}

// Commands and snapshots of learners run in workers. The grader image is a single ESM bundle, so this file is also theirs.
if (!isMainThread && workerData?.kind === 'pool') {
  const own = [Object.prototype, Array.prototype, String.prototype, Map.prototype, Set.prototype].map((p) => [p, Reflect.ownKeys(p).length] as const);
  // The first job in a new worker takes half a second more than the next. Nobody should wait for that.
  for (const id of ['exam-trunk', 'exam-acl']) gradeConsole(id, []);
  const lab = LabSessionRuntime.createVerticalSliceDemo('warm');
  const objectives = structuredClone(lab.currentObjectives);
  gradeJob(JSON.stringify({ submissionId: 'warm', templateId: 'warm', templateVersion: 1, snapshotJson: JSON.stringify(lab.exportSnapshot()), objectives }));
  parentPort!.on('message', (job: Uint8Array) => {
    let done: { value?: Answer; error?: string };
    try {
      done = { value: gradeJob(Buffer.from(job).toString('utf8')) };
    } catch (e) {
      done = { error: (e as Error).message };
    }
    // Nothing a learner sends may reach the next job.
    parentPort!.postMessage({ ...done, spent: own.some(([p, keys]) => Reflect.ownKeys(p).length !== keys) });
  });
}

export function createGraderHttpServer(places = MAX_CONCURRENT) {
  // When time runs out, a whole class submits in the same second: they wait for their turn. The API waits longer
  // than this for an answer (HttpGraderClient).
  const turns = new Turns(places, 1000, 60_000);
  const pool = new Pool<Answer>(new URL(import.meta.url), places, { limit: 10_000, reuse: 500, memoryMb: 256 });
  let held = 0;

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
        const { status, body } = await pool.run(new Uint8Array(Buffer.concat(chunks)));
        send(status, body);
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

  const server = createServer((req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };

    if (req.method === 'GET' && req.url === '/health') {
      return send(200, {
        status: 'ok',
        engineCommit: PINNED_UPSTREAM_COMMIT,
        adapterRevision: ADAPTER_REVISION,
        inFlight: turns.running,
        waiting: turns.waiting,
        maxConcurrent: places,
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
  server.once('close', () => void pool.close());
  return server;
}

const isEntrypoint = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1]!)).href;
if (isMainThread && isEntrypoint) {
  const server = createGraderHttpServer();
  server.listen(PORT, HOST, () => {
    console.log(`[grader] Listening on http://${HOST}:${PORT} (engine ${PINNED_UPSTREAM_COMMIT.slice(0, 7)}, ${MAX_CONCURRENT} at once)`);
  });
}
