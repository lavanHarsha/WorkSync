import { api } from './api';

const STARTUP_TIMEOUT_MS = 80_000;
let pendingProbe: Promise<boolean> | undefined;
let readyAt = 0;

export function prewarmDemo(): Promise<boolean> {
  if (Date.now() - readyAt < 5000) return Promise.resolve(true);
  pendingProbe ??= api.isDemoReady().then(ready => {
    if (ready) readyAt = Date.now();
    return ready;
  }).catch(() => false).finally(() => { pendingProbe = undefined; });
  return pendingProbe;
}

export async function waitForDemo(signal: AbortSignal) {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    const ready = await prewarmDemo();
    signal.throwIfAborted();
    if (ready) return;
    await new Promise(resolve => window.setTimeout(resolve, 1500));
  }
  throw new Error('The demo server is taking longer than expected. Try again when you’re ready.');
}
