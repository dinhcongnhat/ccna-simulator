/** What modules keep for the whole process: counters for ids, MAC addresses and requests. */
const starts: (() => void)[] = [];

/** Registers how a module goes back to the state it is loaded with. */
export function onFresh(start: () => void): void {
  starts.push(start);
}

/**
 * As in a process that has just started: the network built next gets the ids and addresses the first one
 * gets. For a program that builds one network after the other; those built before must not be used any more.
 */
export function startFresh(): void {
  for (const start of starts) start();
}
