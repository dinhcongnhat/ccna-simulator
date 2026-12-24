/** What IOS prints when it does not understand a word; the session puts the ^ marker above it. */
export const INVALID = `Invalid input detected at '^' marker.`;

/** An error the simulator made, as opposed to one the user is told about. */
export const isFault = (err: unknown): err is Error => err instanceof TypeError || err instanceof RangeError || err instanceof ReferenceError;

/** What a device says about an error: its own words, or (when the simulator itself is at fault) that this is so. */
export function complaint(err: unknown): string {
  if (isFault(err)) {
    (globalThis as { console?: { error(...args: unknown[]): void } }).console?.error(err);
    return `% Simulator error: ${err.message}. The command was not completed.`;
  }
  const { message } = err as Error;
  return message.startsWith('%') ? message : `% ${message}`;
}

/** Runs something a terminal asked for: whatever goes wrong, the terminal has something to print. */
export function guarded(run: () => string): string {
  try {
    return run();
  } catch (err) {
    return complaint(err);
  }
}

/** An input error that knows which word is to blame, so the marker can sit under it. */
export class InputError extends Error {
  constructor(readonly word?: string) {
    super(INVALID);
  }
}
export const wrong = (word?: string) => new InputError(word);

/** A command this kind of device does not have: the marker goes under its own keyword. */
export class NoSuchCommand extends InputError {}
