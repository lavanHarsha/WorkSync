import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AppIcon } from '../components/AppIcon';
import { StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { waitForDemo } from '../services/demoWarmup';

const samples = [
  { name: 'Email to Slack Notification', trigger: 'gmail', action: 'slack', status: 'succeeded' },
  { name: 'Form Responses to Discord Alerts', trigger: 'google_forms', action: 'discord', status: 'skipped' },
  { name: 'Webhook Ingestion to Sheets', trigger: 'webhook', action: 'google_sheets', status: 'failed' },
] as const;

export function DemoPage() {
  const { demoLogin } = useAuth();
  const navigate = useNavigate();
  const [retry, setRetry] = useState(0);
  const [status, setStatus] = useState<'warming' | 'opening' | 'error'>('warming');
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setStatus('warming');
    setError('');
    void (async () => {
      try {
        await waitForDemo(signal);
        setStatus('opening');
        await demoLogin(AbortSignal.any([signal, AbortSignal.timeout(20_000)]));
        if (!signal.aborted) navigate('/dashboard', { replace: true });
      } catch (failure) {
        if (signal.aborted) return;
        setStatus('error');
        setError(failure instanceof Error && failure.name !== 'TimeoutError'
          ? failure.message : 'The workspace request expired. You can try again.');
      }
    })();
    return () => controller.abort();
  }, [demoLogin, navigate, retry]);

  return (
    <main className="min-h-screen bg-slate-50 px-6 py-12 text-slate-900 sm:py-20">
      <div className="mx-auto max-w-2xl">
        <Link to="/" className="text-sm font-medium text-brand-700 hover:underline">WorkSync</Link>
        <h1 className="mt-5 text-3xl font-bold tracking-tight">Demo preview</h1>
        <p className="mt-2 text-sm text-slate-600">Sample workflows and execution outcomes from the sandbox.</p>
        <p role="status" className="mt-5 text-sm font-medium text-slate-700">
          {status === 'warming' ? 'Starting the demo server…' : status === 'opening' ? 'Preparing your workspace…' : 'The workspace is unavailable.'}
        </p>
        {status === 'error' && (
          <div className="mt-3 rounded-lg border border-slate-200 bg-white p-4">
            <p role="alert" className="text-sm text-slate-700">{error}</p>
            <button type="button" onClick={() => { setStatus('warming'); setRetry(value => value + 1); }}
              className="mt-3 rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">Try again</button>
          </div>
        )}
        <ul className="mt-6 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
          {samples.map(sample => (
            <li key={sample.name} className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
              <div className="flex items-center gap-3">
                <AppIcon app={sample.trigger} size="sm" />
                <span className="text-slate-400" aria-hidden="true">→</span>
                <AppIcon app={sample.action} size="sm" />
                <span className="text-sm font-medium">{sample.name}</span>
              </div>
              <StatusBadge status={sample.status} size="sm" />
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
