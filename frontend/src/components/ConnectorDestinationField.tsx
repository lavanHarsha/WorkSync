import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import type { ConnectorDestination } from '../types';

interface Props {
  app: 'linear' | 'todoist';
  value: string;
  onChange: (value: string) => void;
  sandbox: boolean;
}

export function ConnectorDestinationField({ app, value, onChange, sandbox }: Props) {
  const [destinations, setDestinations] = useState<ConnectorDestination[]>([]);
  const [cursor, setCursor] = useState<string | null>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController>();
  const isLinear = app === 'linear';
  const resource = isLinear ? 'teams' : 'projects';

  useEffect(() => () => request.current?.abort(), []);

  async function loadDestinations() {
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError('');
    try {
      const response = await api.getAppDestinations(app, cursor ?? undefined, controller.signal);
      if (controller.signal.aborted) return;
      setDestinations(previous => [...new Map([...previous, ...response.destinations].map(item => [item.id, item])).values()]);
      setCursor(response.nextCursor);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : `Could not load ${resource}`);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return (
    <div className="space-y-2">
      <label htmlFor="connector-destination" className="block text-xs font-semibold text-slate-700">
        {isLinear ? 'Linear team ID' : 'Todoist project ID (optional)'}
      </label>
      <input id="connector-destination" value={value} onChange={event => onChange(event.target.value)}
        placeholder={isLinear ? 'Choose a team or paste its ID' : 'Leave blank to use your Todoist Inbox'}
        className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm" />
      {!sandbox && (
        <div className="space-y-2">
          {destinations.length > 0 && (
            <select aria-label={`Available ${resource}`} value={destinations.some(item => item.id === value) ? value : ''}
              onChange={event => onChange(event.target.value)} className="w-full rounded-lg border border-slate-200 bg-white p-2 text-sm">
              <option value="" disabled={isLinear}>{isLinear ? 'Select a team' : 'Use Inbox or select a project'}</option>
              {destinations.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          )}
          {(cursor !== null || error) && <button type="button" disabled={loading} onClick={() => void loadDestinations()}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-60">
            {loading ? 'Loading…' : cursor ? `Load more ${resource}` : `Load ${resource}`}
          </button>}
          {cursor === null && destinations.length === 0 && <p className="text-xs text-slate-600">No available {resource} found.</p>}
          {error && <p role="alert" className="text-xs text-rose-700">{error} <Link className="underline" to="/apps">Open Apps</Link></p>}
        </div>
      )}
      {sandbox && <p className="text-xs text-slate-600">Use a sample destination ID for a simulation.</p>}
    </div>
  );
}
