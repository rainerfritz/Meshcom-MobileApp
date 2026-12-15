// One lock for the connection management of the SQLite plugin (create, retrieve, open, close and the consistency
// check), shared by the main database and the secrets database.
// Why: checkConnectionsConsistency() sends the connections the JS side knows. A connection that is being made is
// already known natively but only enters the JS list when createConnection returns. A consistency check in that
// window drops it on the native side, and every later access fails with "No available connection".
// Queries run outside the lock. Not reentrant: never take it again inside fn.

let tail: Promise<void> = Promise.resolve();

export const withConnLock = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = tail.then(fn, fn);
  tail = run.then(() => undefined, () => undefined);
  return run;
};
