import { useState } from 'react';
import type { IExecution } from '../types';
import { StatusBadge } from './StatusBadge';

function formatMs(value?: number) {
  if (value === undefined) return 'Timing unavailable';
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value)} ms`;
}

function valueText(value: unknown) {
  return value === undefined ? '—' : JSON.stringify(value, null, 2);
}

export function StepTraceInspector({ execution }: { execution: IExecution }) {
  const [attemptNumber, setAttemptNumber] = useState<number>();
  const attempts = execution.attempts ?? [];
  const selected = attempts.find(attempt => attempt.number === attemptNumber) ?? attempts[attempts.length - 1];
  const logs = selected ? selected.logs ?? [] : execution.logs ?? [];

  return (
    <section aria-label="Step Trace Inspector" className="space-y-4">
      {execution.mode === 'demo-fixture' && <p className="text-xs text-slate-600">Sample execution. Timing is unavailable for seeded examples.</p>}
      {attempts.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <label htmlFor="trace-attempt" className="font-medium text-slate-800">Attempt</label>
            <select id="trace-attempt" value={selected?.number ?? ''} onChange={event => setAttemptNumber(Number(event.target.value))}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-800">
              {attempts.map(attempt => <option key={attempt.number} value={attempt.number}>{attempt.number} · {attempt.status}</option>)}
            </select>
            {selected && <><StatusBadge size="sm" status={selected.status} /><span className="text-xs text-slate-600">{formatMs(selected.duration)}</span></>}
          </div>
          {selected?.error && <p className="text-xs text-rose-700">{selected.error}</p>}
          {attempts.some(attempt => attempt.retryDelayMs !== undefined) && (
            <ul aria-label="Retry history" className="space-y-1 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
              {attempts.filter(attempt => attempt.retryDelayMs !== undefined).map(attempt => (
                <li key={attempt.number}>Attempt {attempt.number}{attempt.statusCode ? ` · HTTP ${attempt.statusCode}` : ''} · retry delay {formatMs(attempt.retryDelayMs)}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {logs.length === 0 && <p className="text-sm text-slate-600">Step traces are unavailable for this attempt.</p>}
      {logs.length > 0 && <ol className="space-y-3">
        {logs.map((step, index) => (
          <li key={`${step.step}-${index}`} className="rounded-lg border border-slate-200 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold capitalize text-slate-900">{step.step} <span className="font-normal text-slate-600">· {step.title}</span></h3>
              <div className="flex items-center gap-2"><StatusBadge size="sm" status={step.status} /><span className="text-xs text-slate-600">{formatMs(step.durationMs)}</span></div>
            </div>
            <p className="mt-1.5 text-xs text-slate-600">{step.message}</p>
            {step.diff && (
              <details className="mt-2 text-xs text-slate-700">
                <summary className="cursor-pointer font-medium text-brand-700">Input and output diff</summary>
                {step.diff.changes.length === 0 && <p className="mt-2">No recorded field changes.</p>}
                {step.diff.changes.length > 0 && (
                  <table className="mt-2 w-full table-fixed border-collapse text-left">
                    <thead className="text-slate-600"><tr><th className="p-1.5">Field</th><th className="p-1.5">Input</th><th className="p-1.5">Output</th></tr></thead>
                    <tbody>
                      {step.diff.changes.map(change => (
                        <tr key={change.path} className="border-t border-slate-200 align-top">
                          <th scope="row" className="break-all p-1.5 font-mono font-normal">{change.path}</th>
                          <td className="whitespace-pre-wrap break-all p-1.5 font-mono">{valueText(change.before)}</td>
                          <td className="whitespace-pre-wrap break-all p-1.5 font-mono">{valueText(change.after)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {step.diff.truncated && <p className="mt-2">Some fields were omitted to keep the stored diff within 16 KB.</p>}
              </details>
            )}
          </li>
        ))}
      </ol>}
    </section>
  );
}
