// A long judgement in steps, so that whoever runs it may do something else between two of them
// (`takingTurns`, store/turns.ts). Pure as the rest of this module: a step reads no clock and does
// not know how it is run, and the result is the same however it is.

export type Steps<T> = Generator<undefined, T, undefined>;

/** Runs `steps` to the end in one go. */
export function allAtOnce<T>(steps: Steps<T>): T {
  for (;;) {
    const s = steps.next();
    if (s.done === true) return s.value;
  }
}
