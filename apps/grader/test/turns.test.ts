import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Turns } from '../src/turns';
import { bundle } from './bundle';

const tick = () => new Promise((r) => setTimeout(r, 5));

it('runs no more than the limit and keeps the order', async () => {
  const turns = new Turns(2, 100, 1000);
  const began: number[] = [];
  let most = 0;
  await Promise.all(
    Array.from({ length: 12 }, async (_, i) => {
      expect(await turns.take()).toBe(true);
      began.push(i);
      most = Math.max(most, turns.running);
      await tick();
      turns.done();
    }),
  );
  expect(most).toBe(2);
  expect(began).toEqual([...Array(12).keys()]);
  expect([turns.running, turns.waiting]).toEqual([0, 0]);
});

it('says no when the line is full or the wait is too long, and goes on afterwards', async () => {
  const turns = new Turns(1, 1, 20);
  expect(await turns.take()).toBe(true);
  const second = turns.take();
  expect(await turns.take()).toBe(false);
  expect(await second).toBe(false);
  expect([turns.running, turns.waiting]).toEqual([1, 0]);
  turns.done();
  expect(await turns.take()).toBe(true);
  turns.done();
  expect(turns.running).toBe(0);
});

it('gives the place of someone who left to the next', async () => {
  const turns = new Turns(1, 10, 1000);
  await turns.take();
  const left = new AbortController();
  const second = turns.take(left.signal);
  const third = turns.take();
  left.abort();
  expect(await second).toBe(false);
  expect(await turns.take(left.signal)).toBe(false);
  turns.done();
  expect(await third).toBe(true);
  left.abort();
  expect(turns.running).toBe(1);
  turns.done();
  expect(turns.running).toBe(0);
});

let base = '';
let close = () => {};
beforeAll(async () => {
  const { createGraderHttpServer, remove } = await bundle();
  const server = createGraderHttpServer(1).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => (server.close(), remove());
}, 30_000);
afterAll(() => close());

it('answers a whole class that submits in the same moment', async () => {
  const body = JSON.stringify({ templateId: 'none', filler: 'x'.repeat(200_000) });
  const all = await Promise.all(Array.from({ length: 40 }, () => fetch(base + '/grade', { method: 'POST', body })));
  // The job itself is not a valid one (400); what counts is that nobody is sent away (429).
  expect(new Set(all.map((r) => r.status))).toEqual(new Set([400]));
  expect(await (await fetch(base + '/health')).json()).toMatchObject({ status: 'ok', inFlight: 0, waiting: 0, maxConcurrent: 1 });
});

it('refuses a request that is too large and goes on working', async () => {
  const big = await fetch(base + '/grade', { method: 'POST', body: 'x'.repeat(25 * 1024 * 1024) });
  expect(big.status).toBe(413);
  expect((await fetch(base + '/grade', { method: 'POST', body: '{' })).status).toBe(400);
  expect(await (await fetch(base + '/health')).json()).toMatchObject({ inFlight: 0, waiting: 0 });
});
