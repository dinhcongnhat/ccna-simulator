/** What IOS prints when it does not understand a word; the session puts the ^ marker above it. */
export const INVALID = `Invalid input detected at '^' marker.`;

/** An input error that knows which word is to blame, so the marker can sit under it. */
export class InputError extends Error {
  constructor(readonly word?: string) {
    super(INVALID);
  }
}
export const wrong = (word?: string) => new InputError(word);

/** A command this kind of device does not have: the marker goes under its own keyword. */
export class NoSuchCommand extends InputError {}
