// A repeating timer that also keeps time in a hidden browser tab. Browsers slow a hidden page's own
// timers (Chrome to once a minute after five minutes), which would lose live readings; a worker's
// are not slowed. Without workers (tests, or a browser that refuses one): setInterval.

/** Calls fn every ms until the returned function is called. */
export function every(ms: number, fn: () => void): () => void {
  const own = () => {
    const timer = setInterval(fn, ms);
    return () => clearInterval(timer);
  };
  if (typeof Worker === 'undefined') return own();
  let stop: () => void;
  try {
    const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${Number(ms)})`], { type: 'text/javascript' }));
    const worker = new Worker(url);
    stop = () => {
      worker.terminate();
      URL.revokeObjectURL(url);
    };
    worker.onmessage = fn;
    worker.onerror = () => {
      stop();
      stop = own();
    };
  } catch {
    stop = own();
  }
  return () => stop();
}
