// Wrangler bundles the browser builds of exceljs/jszip, which embed browserify's `process` shim.
// That shim implements process.nextTick with a module-level queue drained via setTimeout(drain, 0).
// In the Workers runtime, timers still pending when a request finishes are cancelled, so a drain
// scheduled at the tail of one request is dropped; the queue then never empties and no further
// drains are ever scheduled, leaving every later readable-stream operation hanging forever.
// Running zero-delay, argument-less timeouts as microtasks removes the cancellation window.
const nativeSetTimeout = globalThis.setTimeout;

globalThis.setTimeout = ((handler: string | ((...a: unknown[]) => void), timeout?: number, ...args: unknown[]) => {
  if (typeof handler === 'function' && (timeout === undefined || timeout === 0) && args.length === 0) {
    queueMicrotask(() => handler());
    return 0;
  }
  return (nativeSetTimeout as (...a: unknown[]) => number)(handler, timeout, ...args);
}) as typeof setTimeout;

export {};
