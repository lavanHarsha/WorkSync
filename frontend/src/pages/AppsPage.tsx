import React, { useState, useEffect } from 'react';
import { api } from '../services/api';
import { IAppDefinition } from '../types';
import { AppIcon } from '../components/AppIcon';
import { Modal } from '../components/Modal';
import { useAuth } from '../context/AuthContext';
import {
  Grid,
  Search,
  CheckCircle2,
  ExternalLink,
  Shield,
  Key,
  RefreshCw,
  Loader2,
  Plug,
  Sparkles,
  AlertCircle,
  X,
} from 'lucide-react';

export const AppsPage: React.FC = () => {
  const { user } = useAuth();
  const sandbox = Boolean(user?.demoExpiresAt);
  const [apps, setApps] = useState<IAppDefinition[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeCategory, setActiveCategory] = useState<string>('All');

  // Connection modal state
  const [selectedApp, setSelectedApp] = useState<IAppDefinition | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [accountSid, setAccountSid] = useState('');
  const [fromNumber, setFromNumber] = useState('');
  const [isConnecting, setIsConnecting] = useState(false);
  const [connectionMessage, setConnectionMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [bannerNotice, setBannerNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const isOAuthApp = (appId: string) => apps.find(app => app.id === appId)?.connectionType === 'oauth';
  const isWebhookApp = (appId: string) => apps.find(app => app.id === appId)?.connectionType === 'webhook';

  const fetchApps = async () => {
    try {
      setIsLoading(true);
      const data = await api.getApps();
      if (data.success) {
        setApps(data.apps);
      }
    } catch (err) {
      console.error('Failed to load apps catalog:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchApps();
    const params = new URLSearchParams(window.location.search);
    const connected = params.get('connected');
    const error = params.get('error');
    const app = params.get('app');

    if (connected === 'true') {
      const appName = app ? app.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : 'Application';
      setBannerNotice({
        type: 'success',
        message: `Authorization completed for ${appName}.`,
      });
      window.history.replaceState({}, '', window.location.pathname);
    } else if (error) {
      setBannerNotice({
        type: 'error',
        message: error === 'access_denied'
          ? 'Authorization was cancelled. Permissions were not granted.'
          : `Authorization failed: ${error}`,
      });
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  const handleOpenConnect = (app: IAppDefinition) => {
    setSelectedApp(app);
    setApiKeyInput('');
    setAccountSid('');
    setFromNumber('');
    setConnectionMessage('');
    setErrorMessage('');
  };

  const handleConnect = async () => {
    if (!selectedApp) return;
    const key = apiKeyInput.trim();
    if (!isOAuthApp(selectedApp.id) && !key) {
      setErrorMessage('Enter the credentials for this connection.');
      return;
    }
    setIsConnecting(true);
    setErrorMessage('');
    try {
      if (isOAuthApp(selectedApp.id)) {
        const res = await api.getOAuthStartUrl(selectedApp.id);
        if (res.success && res.url) {
          window.location.href = res.url;
          return;
        }
      } else {
        const credentials = isWebhookApp(selectedApp.id) ? { webhookUrl: key } : {
          apiKey: key,
          ...(selectedApp.id === 'twilio' ? { accountSid: accountSid.trim(), fromNumber: fromNumber.trim() } : {}),
        };
        const res = await api.connectApp(selectedApp.id, credentials);
        if (res.success) {
          setConnectionMessage(res.message);
          setApps((prev) =>
            prev.map((a) => (a.id === selectedApp.id ? { ...a, connected: true } : a))
          );
          setSelectedApp({ ...selectedApp, connected: true });
          setApiKeyInput('');
        }
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to connect app');
      console.error('Failed to connect app:', err);
    } finally {
      setIsConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    if (!selectedApp) return;
    setIsConnecting(true);
    setErrorMessage('');
    try {
      const res = await api.disconnectApp(selectedApp.id);
      if (res.success) {
        setApps((prev) =>
          prev.map((a) => (a.id === selectedApp.id ? { ...a, connected: false } : a))
        );
        setSelectedApp(null);
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to disconnect app');
      console.error('Failed to disconnect app:', err);
    } finally {
      setIsConnecting(false);
    }
  };

  const categories = [
    'All',
    'Communication',
    'Team Chat',
    'Community & Chat',
    'Productivity',
    'Automation',
    'Artificial Intelligence',
    'Finances & Payments',
    'Developer Tools',
    'Forms & Surveys',
  ];

  const filteredApps = apps.filter((app) => {
    const matchesCategory = activeCategory === 'All' || app.category === activeCategory;
    const matchesSearch =
      app.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      app.description.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCategory && matchesSearch;
  });

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
          App Marketplace & Integrations
        </h1>
        <p className="text-sm text-slate-500 mt-0.5">
          {sandbox ? 'Browse connectors. Live connections require a regular account.' : 'Connect your favorite apps and cloud services to automate workflows with WorkSync'}
        </p>
      </div>

      {bannerNotice && (
        <div
          className={`p-4 rounded-2xl flex items-center justify-between border text-xs shadow-xs transition-all ${
            bannerNotice.type === 'success'
              ? 'bg-emerald-50 border-emerald-200/80 text-emerald-800'
              : 'bg-rose-50 border-rose-200/80 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {bannerNotice.type === 'success' ? (
              <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle size={16} className="text-rose-600 shrink-0" />
            )}
            <span className="font-semibold">{bannerNotice.message}</span>
          </div>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setBannerNotice(null)}
            className="p-1 rounded-lg hover:bg-black/5 text-slate-500 hover:text-slate-800 transition-colors"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
        <div className="flex flex-wrap items-center gap-1.5 w-full lg:w-auto">
          {categories.map((cat) => (
            <button
              key={cat}
              onClick={() => setActiveCategory(cat)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all ${
                activeCategory === cat
                  ? 'bg-brand-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="relative w-full lg:w-64 shrink-0">
          <input
            type="text"
            aria-label="Search integrations"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search integrations..."
            className="w-full pl-9 pr-4 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-brand-500 bg-slate-50 focus:bg-white"
          />
          <Search size={14} className="absolute left-3 top-2.5 text-slate-400" />
        </div>
      </div>

      {/* Apps Grid */}
      {isLoading ? (
        <div className="flex flex-col items-center justify-center py-20">
          <Loader2 size={32} className="text-brand-600 animate-spin mb-3" />
          <p className="text-xs text-slate-500">Loading integration marketplace...</p>
        </div>
      ) : filteredApps.length === 0 ? (
        <div className="text-center py-16 bg-white rounded-3xl border border-slate-200/80 shadow-xs">
          <Search size={36} className="text-slate-300 mx-auto mb-3" />
          <h3 className="font-bold text-slate-800 text-base">No integrations found</h3>
          <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
            Try clearing your search query or choosing a different category.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
          {filteredApps.map((app) => (
            <div
              key={app.id}
              className="p-6 rounded-3xl bg-white border border-slate-200/80 hover:border-brand-300 hover:shadow-md transition-all flex flex-col justify-between group"
            >
              <div>
                <div className="flex items-center justify-between mb-4">
                  <AppIcon app={app.id} size="lg" />
                  {app.connected ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-semibold border border-emerald-200/60">
                      <CheckCircle2 size={12} className="text-emerald-500" />
                      Connected
                    </span>
                  ) : (
                    <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 text-xs font-medium">
                      Not Connected
                    </span>
                  )}
                </div>

                <div className="mb-2">
                  <span className="text-[10px] uppercase font-bold tracking-wider text-slate-600">
                    {app.category}
                  </span>
                  <h3 className="text-base font-bold text-slate-900 group-hover:text-brand-600 transition-colors">
                    {app.name}
                  </h3>
                </div>

                <p className="text-xs text-slate-500 leading-relaxed mb-6 line-clamp-3">
                  {app.description}
                </p>
              </div>

              <div className="pt-4 border-t border-slate-100 flex items-center justify-between">
                <span className="text-[11px] text-slate-600">
                  {app.triggers?.length || 0} {(app.triggers?.length || 0) === 1 ? 'Trigger' : 'Triggers'} · {app.actions?.length || 0} {(app.actions?.length || 0) === 1 ? 'Action' : 'Actions'}
                </span>

                {!sandbox && app.connectionType !== 'built-in' && <button
                  type="button"
                  onClick={() => handleOpenConnect(app)}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all ${
                    app.connected
                      ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      : 'bg-brand-600 text-white hover:bg-brand-700 shadow-sm shadow-brand-500/20'
                  }`}
                >
                  {app.connected ? 'Manage' : 'Connect'}
                </button>}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Integration Setup Modal */}
      <Modal
        isOpen={Boolean(selectedApp)}
        onClose={() => setSelectedApp(null)}
        title={
          selectedApp && (
            <div className="flex items-center gap-3">
              <AppIcon app={selectedApp.id} size="sm" />
              <span>{selectedApp.connected ? 'Manage' : 'Connect'} {selectedApp.name}</span>
            </div>
          )
        }
        maxWidth="md"
      >
        {selectedApp && (
          <div className="space-y-6">
            <p className="text-xs text-slate-600">
              Authorize WorkSync to securely exchange triggers and execute actions on behalf of your {selectedApp.name} account.
            </p>

            {isOAuthApp(selectedApp.id) ? (
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                  <Shield size={14} className="text-brand-600" />
                  <span>OAuth 2.0 Authorization</span>
                </div>
                <p className="text-xs text-slate-600">
                  Connecting to {selectedApp.name} will redirect you to the {selectedApp.name} authorization screen to grant secure access.
                </p>
              </div>
            ) : isWebhookApp(selectedApp.id) ? (
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                  <Shield size={14} className="text-brand-600" />
                  <span>Incoming Webhook URL</span>
                </div>
                <div>
                  <label htmlFor="provider-credential" className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1">
                    Webhook URL
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                      <Key size={14} />
                    </div>
                    <input
                      id="provider-credential"
                      type="url"
                      value={apiKeyInput}
                      onChange={(e) => setApiKeyInput(e.target.value)}
                      placeholder={
                        selectedApp.id === 'slack'
                          ? 'https://hooks.slack.com/services/...'
                          : selectedApp.id === 'discord'
                          ? 'https://discord.com/api/webhooks/...'
                          : 'https://...webhook.office.com/...'
                      }
                      className="w-full pl-9 pr-3 py-2 bg-white rounded-xl border border-slate-200 text-xs font-mono text-slate-800"
                    />
                  </div>
                </div>
                <p className="text-[11px] text-slate-400">
                  Paste your {selectedApp.name} webhook URL to deliver real notifications directly into your channel.
                </p>
              </div>
            ) : (
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                  <Shield size={14} className="text-brand-600" />
                  <span>
                    {selectedApp.id === 'openai'
                      ? 'OpenAI API Credentials'
                      : selectedApp.id === 'telegram'
                      ? 'Telegram Bot Token'
                      : selectedApp.id === 'airtable'
                      ? 'Airtable Personal Access Token'
                      : selectedApp.id === 'twilio'
                      ? 'Twilio Auth Credentials'
                      : selectedApp.id === 'stripe'
                      ? 'Stripe API Keys'
                      : 'Credentials'}
                  </span>
                </div>
                <div>
                  <label htmlFor="provider-credential" className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1">
                    {selectedApp.id === 'openai'
                      ? 'OpenAI API Key (sk-...)'
                      : selectedApp.id === 'telegram'
                      ? 'Bot Token'
                      : selectedApp.id === 'airtable'
                      ? 'Personal Access Token (pat...)'
                      : selectedApp.id === 'twilio'
                      ? 'Auth Token'
                      : selectedApp.id === 'stripe'
                      ? 'Secret Key (sk_test_... / sk_live_...)'
                      : selectedApp.id === 'linear'
                      ? 'Linear personal API key'
                      : selectedApp.id === 'todoist'
                      ? 'Todoist API token'
                      : 'API Key or Access Token'}
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                      <Key size={14} />
                    </div>
                    <input
                      id="provider-credential"
                      type="password"
                      value={apiKeyInput}
                      onChange={(e) => setApiKeyInput(e.target.value)}
                      placeholder={
                        selectedApp.id === 'openai'
                          ? 'sk-proj-... or sk-...'
                          : selectedApp.id === 'telegram'
                          ? '123456789:ABCdefGhIJKlmNoPQ...'
                          : selectedApp.id === 'airtable'
                          ? 'pat.xxxxxxxxxxxxxxxx'
                          : selectedApp.id === 'twilio'
                          ? 'Enter Twilio Auth Token'
                          : selectedApp.id === 'stripe'
                          ? 'sk_test_51...'
                          : 'Enter a provider credential'
                      }
                      className="w-full pl-9 pr-3 py-2 bg-white rounded-xl border border-slate-200 text-xs font-mono text-slate-800"
                    />
                  </div>
                </div>
                {selectedApp.id === 'twilio' && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="text-xs text-slate-700">Account SID
                      <input value={accountSid} onChange={event => setAccountSid(event.target.value)} placeholder="AC…"
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono" />
                    </label>
                    <label className="text-xs text-slate-700">Default sender (optional)
                      <input value={fromNumber} onChange={event => setFromNumber(event.target.value)} placeholder="+15551234567"
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono" />
                    </label>
                  </div>
                )}
                <p className="text-[11px] text-slate-400">
                  {selectedApp.id === 'openai'
                    ? 'Your secret API key will be encrypted at rest and used only for your workflows.'
                    : selectedApp.id === 'telegram'
                    ? 'Obtain your bot token by messaging @BotFather on Telegram.'
                    : selectedApp.id === 'airtable'
                    ? 'Generate a personal access token under Airtable Developer Hub.'
                    : selectedApp.id === 'stripe'
                    ? 'Find your Secret Key under Stripe Dashboard > Developers > API keys.'
                    : 'Credentials are encrypted with AES-256-GCM before storage.'}
                </p>
              </div>
            )}

            {errorMessage && (
              <div className="p-3 bg-rose-50 rounded-xl border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
                <span>{errorMessage}</span>
              </div>
            )}

            {connectionMessage && (
              <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2">
                <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
                <span>{connectionMessage}</span>
              </div>
            )}

            <div className="flex items-center justify-between pt-2">
              {selectedApp.connected ? (
                <button
                  type="button"
                  onClick={handleDisconnect}
                  disabled={isConnecting}
                  className="px-3.5 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 rounded-xl transition-colors"
                >
                  Disconnect App
                </button>
              ) : (
                <div />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedApp(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>

                <button
                  type="button"
                  onClick={handleConnect}
                  disabled={isConnecting}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold shadow-md shadow-brand-500/20"
                >
                  {isConnecting ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Plug size={14} />
                  )}
                  <span>
                    {isOAuthApp(selectedApp.id)
                      ? isConnecting
                        ? 'Redirecting...'
                        : `Authorize with ${selectedApp.name}`
                      : selectedApp.connected
                      ? 'Save & Reconnect'
                      : 'Authorize & Connect'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
