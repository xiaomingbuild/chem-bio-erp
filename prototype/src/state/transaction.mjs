// One page transaction (WP-FIX STATE-01). `read` returns the stored state with its load migrations, never the page
// view; `fn` returns the next state. An action that returns the state it was given (a backup or an export) is
// read-only and writes nothing, so loading the page never reaches storage on its own.
export async function runTransaction({read, write}, fn) {
  const previous = await read(),
    next = await fn(previous);
  if (next === previous) return {state: previous, written: false};
  await write(next, {expectedRevision: previous.revision});
  return {state: next, written: true};
}
