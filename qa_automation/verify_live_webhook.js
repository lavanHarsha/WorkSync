// Run against disposable local containers. The smoke suite signs the raw request
// body and checks that the worker persists exactly one run for an idempotency key.
import('./smoke-release.mjs').catch(error => {
  console.error(error);
  process.exitCode = 1;
});
