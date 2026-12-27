import type { TraceDiff } from '../types';

const REDACTED = '[redacted]';
const MAX_TRACE_BYTES = 16 * 1024;
const CREDENTIAL_FIELD = /authorization|cookie|token|secret|password|api[_-]?key|credential|signature|rawbody|responsebody|^headers$/i;
const CONNECTOR_URL = /https?:\/\/(?:hooks\.slack(?:-gov)?\.com|(?:[\w-]+\.)?discord(?:app)?\.com\/api(?:\/v\d+)?\/webhooks)\/[^\s"'<>]+/gi;
const CREDENTIAL_TEXT = /\b(?:Bearer|Basic)\s+[^\s"'<>]+|\b(?:xox[a-z]-|whsec_|gh[pousr]_|github_pat_)[\w-]+|\beyJ[\w-]+\.[\w-]+\.[\w-]+/gi;
const CREDENTIAL_QUERY = /([?&][\w-]*(?:token|secret|password|key|signature)=)[^&\s"'<>]+/gi;

export function redactText(value: string): string {
  return value.replace(CONNECTOR_URL, REDACTED)
    .replace(CREDENTIAL_TEXT, REDACTED)
    .replace(CREDENTIAL_QUERY, `$1${REDACTED}`)
    .slice(0, 2048);
}

function sanitize(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return redactText(value);
  if (value === null || typeof value !== 'object') return value;
  if (depth >= 6) return '[truncated]';
  if (Array.isArray(value)) return value.slice(0, 50).map(item => sanitize(item, depth + 1));

  return Object.fromEntries(Object.entries(value).slice(0, 50).map(([key, item]) => {
    const safeKey = redactText(key);
    const sensitive = CREDENTIAL_FIELD.test(key) || safeKey !== key;
    return [safeKey, sensitive ? REDACTED : sanitize(item, depth + 1)];
  }));
}

export function tracePayload(payload: unknown): Record<string, unknown> {
  const sanitized = sanitize(payload) as Record<string, unknown>;
  return Buffer.byteLength(JSON.stringify(sanitized ?? {})) > MAX_TRACE_BYTES
    ? { truncated: true }
    : sanitized ?? {};
}

function isContainer(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

export function traceDiff(before: unknown, after: unknown): TraceDiff {
  const diff: TraceDiff = { changes: [], truncated: false };
  // Reserve space for a truncation marker, including its property name and JSON delimiters.
  let bytes = Buffer.byteLength(JSON.stringify(diff));
  const visit = (input: unknown, output: unknown, path: string) => {
    if (diff.truncated || Object.is(input, output)) return;
    if ((isContainer(input) && (output === undefined || isContainer(output))) ||
        (input === undefined && isContainer(output))) {
      const left = isContainer(input) ? input : {};
      const right = isContainer(output) ? output : {};
      const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
      for (const key of keys) {
        const segment = key.replaceAll('~', '~0').replaceAll('/', '~1');
        visit(Object.hasOwn(left, key) ? left[key] : undefined, Object.hasOwn(right, key) ? right[key] : undefined, `${path}/${segment}`);
        if (diff.truncated) break;
      }
      return;
    }
    const change = { path: path || '/', before: input, after: output };
    bytes += Buffer.byteLength(JSON.stringify(change)) + 1;
    if (bytes > MAX_TRACE_BYTES) diff.truncated = true;
    else diff.changes.push(change);
  };
  visit(sanitize(before), sanitize(after), '');
  return diff;
}
