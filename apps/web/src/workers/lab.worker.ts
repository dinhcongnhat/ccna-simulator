import {
  createWorkerMessageHandler,
  type WorkerRequestMessage,
} from '@ccna-sim/lab-runtime';

/**
 * Dedicated Web Worker owning an isolated `@ccna-sim/lab-runtime` session.
 * All incoming/outgoing payloads are pure serializable DTOs (structuredClone-safe).
 */
const handleMessage = createWorkerMessageHandler();

self.onmessage = (event: MessageEvent<WorkerRequestMessage>) => {
  const response = handleMessage(event.data);
  self.postMessage(response);
};
