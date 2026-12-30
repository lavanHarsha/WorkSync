import React, { useState, useEffect } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { api } from '../services/api';
import { IWorkflow, TriggerApp, ActionApp } from '../types';
import { AppIcon } from '../components/AppIcon';
import { ExecutionTestModal } from '../components/ExecutionTestModal';
import { ConnectorDestinationField } from '../components/ConnectorDestinationField';
import { useAuth } from '../context/AuthContext';
import { formatAppName } from '../utils/formatters';
import {
  ArrowLeft,
  ArrowRight,
  ArrowDown,
  CheckCircle2,
  Sparkles,
  Play,
  Save,
  Copy,
  Check,
  Plus,
  Trash2,
  Info,
  Sliders,
  Layers,
  HelpCircle,
  Loader2,
  AlertCircle,
  ExternalLink,
  Key,
  Terminal,
  Shield,
} from 'lucide-react';

const actionId = (label: string) => label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
const simulatedTriggers = new Set<TriggerApp>(['slack', 'discord', 'stripe']);

export const WorkflowBuilderPage: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { id } = useParams<{ id: string }>();
  const isEditing = Boolean(id);

  const [currentStep, setCurrentStep] = useState<number>(1);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [saveSuccess, setSaveSuccess] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Workflow Form State
  const [name, setName] = useState('New Automated Flow');
  const [description, setDescription] = useState('');
  const [enabled, setEnabled] = useState(true);

  // Trigger State
  const [selectedTriggerApp, setSelectedTriggerApp] = useState<TriggerApp>('gmail');
  const [selectedTriggerEvent, setSelectedTriggerEvent] = useState('New Email');
  const [triggerParams, setTriggerParams] = useState<Record<string, any>>({
    emailAddress: '',
    subjectFilter: '',
  });
  const [webhookUrl, setWebhookUrl] = useState('');
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [webhookSecret, setWebhookSecret] = useState('');
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [copiedCurl, setCopiedCurl] = useState(false);

  // Optional Conditions State
  const [conditions, setConditions] = useState<
    Array<{ field: string; operator: 'equals' | 'contains' | 'not_contains' | 'greater_than' | 'less_than' | 'exists'; value: string }>
  >([]);

  // Action State
  const [selectedActionApp, setSelectedActionApp] = useState<ActionApp>('slack');
  const [selectedActionType, setSelectedActionType] = useState('send_message');
  const [actionParams, setActionParams] = useState<Record<string, any>>({
    channel: '#general',
    message: 'WorkSync Alert: New email from {{trigger.sender}} regarding "{{trigger.subject}}"',
  });

  // Saved Workflow & Test Modal
  const [savedWorkflow, setSavedWorkflow] = useState<IWorkflow | null>(null);
  const [testModalOpen, setTestModalOpen] = useState(false);
  const [lastFocusedField, setLastFocusedField] = useState<string | null>(null);

  const resetBuilderState = () => {
    setCurrentStep(1);
    setSaveSuccess(false);
    setError(null);
    setSavedWorkflow(null);
    setName('New Automated Flow');
    setDescription('');
    setEnabled(true);
    setSelectedTriggerApp('gmail');
    setSelectedTriggerEvent('New Email');
    setTriggerParams({ emailAddress: '', subjectFilter: '' });
    setWebhookSecret('');
    setConditions([]);
    setSelectedActionApp('slack');
    setSelectedActionType('send_message');
    setActionParams({
      channel: '#general',
      message: 'WorkSync Alert: New email from {{trigger.sender}} regarding "{{trigger.subject}}"',
    });
    const generatedWhId = 'wh_' + Math.random().toString(36).substring(2, 12);
    setWebhookUrl(api.getWebhookUrl(generatedWhId));
  };

  // Load existing workflow if editing, or reset state when creating a new one
  useEffect(() => {
    if (id) {
      loadWorkflow(id);
    } else {
      resetBuilderState();
    }
  }, [id]);

  const loadWorkflow = async (workflowId: string) => {
    try {
      setIsLoading(true);
      const res = await api.getWorkflow(workflowId);
      if (res.success && res.workflow) {
        const wf = res.workflow;
        setSavedWorkflow(wf);
        setName(wf.name);
        setDescription(wf.description || '');
        setEnabled(wf.enabled);

        setSelectedTriggerApp(wf.trigger.app);
        setSelectedTriggerEvent(wf.trigger.event);
        setTriggerParams(wf.trigger.parameters || {});

        if (wf.trigger.webhookId) {
          setWebhookUrl(api.getWebhookUrl(wf.trigger.webhookId));
        }
        if (wf.webhookSecret) {
          setWebhookSecret(wf.webhookSecret);
        }

        setSelectedActionApp(wf.action.app);
        setSelectedActionType(actionId(wf.action.action));
        setActionParams(wf.action.parameters || {});

        if (wf.conditions) {
          setConditions(wf.conditions as any);
        }
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load workflow details');
    } finally {
      setIsLoading(false);
    }
  };

  // Supported Trigger Apps & Events
  const triggerAppOptions: Array<{
    id: TriggerApp;
    name: string;
    description: string;
    events: string[];
  }> = [
    {
      id: 'gmail',
      name: 'Gmail',
      description: 'Trigger when new emails or attachments arrive',
      events: ['New Email', 'New Attachment'],
    },
    {
      id: 'google_sheets',
      name: 'Google Sheets',
      description: 'Trigger on appended rows in spreadsheets',
      events: ['New Spreadsheet Row'],
    },
    {
      id: 'google_forms',
      name: 'Google Forms',
      description: 'Trigger upon new responses or survey submissions',
      events: ['New Form Response'],
    },
    {
      id: 'slack',
      name: 'Slack',
      description: 'Simulate a public channel message or mention',
      events: ['New Channel Message', 'New Mention'],
    },
    {
      id: 'webhook',
      name: 'Webhooks by WorkSync',
      description: 'Catch real-time incoming HTTP POST payloads',
      events: ['Catch Webhook'],
    },
    {
      id: 'schedule',
      name: 'Schedule by WorkSync',
      description: 'Run periodically on timer or cron frequencies',
      events: ['Scheduled Event', 'Every Hour', 'Every Day'],
    },
    {
      id: 'notion',
      name: 'Notion',
      description: 'Trigger when database entries or pages are added',
      events: ['New Database Page'],
    },
    {
      id: 'discord',
      name: 'Discord',
      description: 'Simulate a channel message',
      events: ['New Channel Message'],
    },
    {
      id: 'github',
      name: 'GitHub',
      description: 'Poll newly opened repository issues and pull requests',
      events: ['New Issue Opened', 'Pull Request Created'],
    },
    {
      id: 'airtable',
      name: 'Airtable',
      description: 'Trigger on new records created in Airtable bases',
      events: ['New Record'],
    },
    {
      id: 'stripe',
      name: 'Stripe',
      description: 'Simulate payment or customer events',
      events: ['Payment Succeeded', 'New Customer'],
    },
  ];

  // Supported Action Apps & Events
  const actionAppOptions: Array<{
    id: ActionApp;
    name: string;
    description: string;
    actions: string[];
  }> = [
    {
      id: 'slack',
      name: 'Slack',
      description: 'Post a message to the channel configured by your Slack webhook',
      actions: ['Send Message'],
    },
    {
      id: 'gmail',
      name: 'Gmail',
      description: 'Send automated emails with dynamic variables',
      actions: ['Send Email'],
    },
    {
      id: 'google_sheets',
      name: 'Google Sheets',
      description: 'Append a row in Google Sheets',
      actions: ['Add Row'],
    },
    {
      id: 'discord',
      name: 'Discord',
      description: 'Post webhook messages to Discord channels',
      actions: ['Send Message'],
    },
    {
      id: 'teams',
      name: 'Microsoft Teams',
      description: 'Send cards or messages to Teams channels',
      actions: ['Send Message'],
    },
    {
      id: 'openai',
      name: 'OpenAI',
      description: 'Generate text, summarize documents, or analyze sentiment',
      actions: ['Generate Text', 'Summarize', 'Analyze Sentiment'],
    },
    {
      id: 'telegram',
      name: 'Telegram',
      description: 'Send alerts, updates, and messages via Telegram Bot',
      actions: ['Send Message'],
    },
    {
      id: 'airtable',
      name: 'Airtable',
      description: 'Create rows and insert structured records into Airtable tables',
      actions: ['Create Record'],
    },
    {
      id: 'twilio',
      name: 'Twilio',
      description: 'Deliver SMS text messages and real-time alerts to phone numbers',
      actions: ['Send SMS'],
    },
    {
      id: 'stripe',
      name: 'Stripe',
      description: 'Create a Stripe customer',
      actions: ['Create Customer'],
    },
    {
      id: 'github',
      name: 'GitHub',
      description: 'Create an issue in a repository',
      actions: ['Create Issue'],
    },
    {
      id: 'notion',
      name: 'Notion',
      description: 'Insert new items into Notion databases',
      actions: ['Create Page'],
    },
    {
      id: 'webhook',
      name: 'Webhooks',
      description: 'Dispatch custom HTTP POST/GET requests to external APIs',
      actions: ['Send Request'],
    },
    {
      id: 'linear', name: 'Linear', description: 'Create an issue in a connected team', actions: ['Create Issue'],
    },
    {
      id: 'todoist', name: 'Todoist', description: 'Create a task in your Inbox or a connected project', actions: ['Create Task'],
    },
  ];
  const currentActions = actionAppOptions.find(app => app.id === selectedActionApp)?.actions ?? [];
  const currentActionLabel = currentActions.find(option => actionId(option) === selectedActionType) ?? selectedActionType;

  // Switch trigger app and update defaults
  const handleSelectTriggerApp = (appId: TriggerApp) => {
    setSelectedTriggerApp(appId);
    if (simulatedTriggers.has(appId)) setEnabled(false);
    const appDef = triggerAppOptions.find((a) => a.id === appId);
    if (appDef && appDef.events.length > 0) {
      setSelectedTriggerEvent(appDef.events[0]);
    }

    // Set sensible default parameters
    if (appId === 'gmail') {
      setTriggerParams({ emailAddress: '', subjectFilter: '' });
    } else if (appId === 'google_sheets') {
      setTriggerParams({ spreadsheetId: '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms', sheetName: 'Sheet1' });
    } else if (appId === 'google_forms') {
      setTriggerParams({ formId: 'form_feedback_q3' });
    } else if (appId === 'webhook') {
      const whId = 'wh_' + Math.random().toString(36).substring(2, 12);
      setTriggerParams({ eventName: 'lead.created', webhookId: whId });
      setWebhookUrl(api.getWebhookUrl(whId));
    } else if (appId === 'schedule') {
      setTriggerParams({ frequency: 'every_hour' });
    } else if (appId === 'airtable') {
      setTriggerParams({ baseId: 'app_crm_workspace', tableName: 'Leads' });
    } else if (appId === 'stripe') {
      setTriggerParams({ minAmount: 0, currency: 'usd' });
    } else {
      setTriggerParams({});
    }
  };

  // Switch action app and update defaults
  const handleSelectActionApp = (appId: ActionApp) => {
    setSelectedActionApp(appId);
    const appDef = actionAppOptions.find((a) => a.id === appId);
    if (appDef && appDef.actions.length > 0) {
      setSelectedActionType(actionId(appDef.actions[0]));
    }

    // Set sensible default parameters
    if (appId === 'slack') {
      setActionParams({
        channel: '#general',
        message: 'Notification from WorkSync: {{trigger.subject || trigger.message}}',
      });
    } else if (appId === 'gmail') {
      setActionParams({
        recipient: 'team@company.com',
        subject: 'WorkSync Alert: {{trigger.subject}}',
        message: 'Hello team,\n\nA new trigger occurred in WorkSync.\nDetails: {{trigger.body || trigger.snippet}}',
      });
    } else if (appId === 'google_sheets') {
      setActionParams({
        spreadsheetId: '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms',
        sheetName: 'Sheet1',
      });
    } else if (appId === 'discord') {
      setActionParams({
        channelId: 'general-alerts',
        message: '🚀 Automated alert: {{trigger.subject || trigger.event}}',
      });
    } else if (appId === 'teams') {
      setActionParams({
        team: 'Engineering',
        channel: 'General',
        message: 'WorkSync system update: {{trigger.subject}}',
      });
    } else if (appId === 'openai') {
      setActionParams({
        prompt: 'Draft a polite and professional acknowledgement reply for:\n{{trigger.body || trigger.snippet || trigger.answers}}',
        model: 'gpt-4o-mini',
      });
    } else if (appId === 'telegram') {
      setActionParams({
        chatId: '@worksync_alerts',
        message: '🔔 WorkSync Alert: {{trigger.subject || trigger.event}}\n\nDetails: {{trigger.body || trigger.snippet || trigger.respondentEmail}}',
      });
    } else if (appId === 'airtable') {
      setActionParams({
        baseId: 'app_crm_workspace',
        tableName: 'Responses',
        Name: '{{trigger.respondentEmail || trigger.sender}}',
        Notes: '{{trigger.subject || trigger.body}}',
      });
    } else if (appId === 'twilio') {
      setActionParams({
        to: '+1234567890',
        message: 'WorkSync Alert: {{trigger.subject || trigger.event}} occurred at {{trigger.timestamp}}',
      });
    } else if (appId === 'stripe') {
      setActionParams({
        name: '{{trigger.respondentEmail || trigger.sender}}',
        email: '{{trigger.respondentEmail || trigger.email}}',
        description: 'Customer created from WorkSync workflow',
      });
    } else if (appId === 'github') {
      setActionParams({
        repo: 'organization/repo',
        title: 'WorkSync Issue: {{trigger.subject}}',
        body: 'Automated issue created from WorkSync trigger: {{trigger.body || trigger.snippet}}',
      });
    } else if (appId === 'webhook') {
      setActionParams({
        url: 'https://api.external-service.com/v1/ingest',
        method: 'POST',
      });
    } else if (appId === 'notion') {
      setActionParams({
        databaseId: 'Tasks & Automation DB',
        title: 'WorkSync: {{trigger.subject}}',
      });
    } else if (appId === 'linear') {
      setActionParams({ title: 'WorkSync follow-up', teamId: '', description: '' });
    } else if (appId === 'todoist') {
      setActionParams({ content: 'WorkSync follow-up', projectId: '', description: '' });
    }
  };

  // Helper to insert dynamic variable tag into the last focused action field (or sensible default)
  const defaultVariableField = (): string => {
    if (selectedActionApp === 'linear' || selectedActionApp === 'todoist') return 'description';
    if (selectedActionApp === 'openai') return 'prompt';
    if (selectedActionApp === 'google_sheets') return 'columns';
    if (selectedActionApp === 'github' || selectedActionApp === 'webhook') return 'body';
    if (selectedActionApp === 'airtable') return 'Notes';
    if (selectedActionApp === 'notion') return 'title';
    if (selectedActionApp === 'stripe') return 'description';
    return 'message';
  };

  const insertVariableTag = (tag: string) => {
    const field = lastFocusedField || defaultVariableField();
    setActionParams((prev) => ({
      ...prev,
      [field]: (prev[field] || '') + ` {{trigger.${tag}}}`,
    }));
  };

  const handleCopyWebhookUrl = () => {
    if (webhookUrl) {
      navigator.clipboard.writeText(webhookUrl);
      setCopiedWebhook(true);
      setTimeout(() => setCopiedWebhook(false), 2000);
    }
  };

  const handleCopySecret = () => {
    if (webhookSecret) {
      navigator.clipboard.writeText(webhookSecret);
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 2000);
    }
  };

  const handleCopyCurl = () => {
    const curlCmd = `curl -X POST "${webhookUrl}" \\
  -H "Content-Type: application/json" \\
  -H "X-WorkSync-Secret: ${webhookSecret || 'whsec_your_secret_here'}" \\
  -d '{"event": "lead.created", "email": "user@example.com"}'`;
    navigator.clipboard.writeText(curlCmd);
    setCopiedCurl(true);
    setTimeout(() => setCopiedCurl(false), 2000);
  };

  // Condition Helpers
  const addCondition = () => {
    setConditions([
      ...conditions,
      { field: 'trigger.subject', operator: 'contains', value: '' },
    ]);
  };

  const removeCondition = (index: number) => {
    setConditions(conditions.filter((_, i) => i !== index));
  };

  const updateCondition = (index: number, key: string, val: string) => {
    setConditions(
      conditions.map((c, i) => (i === index ? { ...c, [key]: val } : c))
    );
  };

  // Save workflow payload
  const handleSaveWorkflow = async () => {
    if (!name.trim()) {
      setError('Please provide a name for your workflow');
      setCurrentStep(1);
      return;
    }
    if (selectedActionApp === 'linear' && (!actionParams.teamId?.trim() || !actionParams.title?.trim())) {
      setError('Enter a Linear team ID and issue title.');
      setCurrentStep(5);
      return;
    }
    if (selectedActionApp === 'todoist' && !actionParams.content?.trim()) {
      setError('Enter Todoist task content.');
      setCurrentStep(5);
      return;
    }

    setIsSaving(true);
    setError(null);

    const payload: Partial<IWorkflow> = {
      name,
      description,
      trigger: {
        app: selectedTriggerApp,
        event: selectedTriggerEvent,
        parameters: triggerParams,
        webhookId: selectedTriggerApp === 'webhook' ? triggerParams.webhookId : undefined,
      },
      action: {
        app: selectedActionApp,
        action: selectedActionType,
        parameters: actionParams,
      },
      conditions: conditions.filter((c) => c.field && (c.value || c.operator === 'exists')),
      enabled: simulatedTriggers.has(selectedTriggerApp) ? false : enabled,
    };

    try {
      let result;
      const existingId = id || savedWorkflow?._id;
      if (existingId) {
        result = await api.updateWorkflow(existingId, payload);
      } else {
        result = await api.createWorkflow(payload);
      }

      if (result.success && result.workflow) {
        setSavedWorkflow(result.workflow);
        if (result.workflow.webhookSecret) {
          setWebhookSecret(result.workflow.webhookSecret);
        }
        setSaveSuccess(true);
        setTimeout(() => setSaveSuccess(false), 3000);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to save workflow');
    } finally {
      setIsSaving(false);
    }
  };

  const stepsList = [
    { number: 1, title: 'Workflow Details', desc: 'Name and description' },
    { number: 2, title: 'Choose Trigger', desc: 'Select trigger app' },
    { number: 3, title: 'Configure Trigger', desc: 'Setup trigger rules' },
    { number: 4, title: 'Choose Action', desc: 'Select destination app' },
    { number: 5, title: 'Configure Action', desc: 'Format action payload' },
    { number: 6, title: 'Review & Test', desc: 'Verify and run simulation' },
  ];

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh]">
        <Loader2 size={36} className="text-brand-600 animate-spin mb-3" />
        <p className="text-sm font-medium text-slate-500">Loading workflow builder canvas...</p>
      </div>
    );
  }

  return (
    <div className="space-y-8 pb-16">
      {/* Top Header Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Link
            to="/workflows"
            aria-label="Back to workflows"
            className="p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 transition-colors"
          >
            <ArrowLeft size={18} />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">
                {isEditing ? 'Edit Workflow' : 'Visual Workflow Builder'}
              </h1>
              <span className="px-2 py-0.5 rounded-full bg-brand-50 text-brand-700 text-xs font-semibold border border-brand-200">
                Step {currentStep} of 6
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Connect triggers, evaluate filters, and execute automated actions
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={handleSaveWorkflow}
            disabled={isSaving}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs transition-all shadow-xs active:scale-95 disabled:opacity-70"
          >
            {isSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
            <span>{isSaving ? 'Saving...' : 'Save Workflow'}</span>
          </button>

          <button
            onClick={() => {
              if (savedWorkflow) {
                setTestModalOpen(true);
              } else {
                handleSaveWorkflow().then(() => setTestModalOpen(true));
              }
            }}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-700 hover:to-indigo-700 text-white font-bold text-xs shadow-md shadow-brand-500/20 transition-all active:scale-95"
          >
            <Play size={14} fill="currentColor" />
            <span>Test Workflow</span>
          </button>
        </div>
      </div>

      {/* Success & Error alerts */}
      {saveSuccess && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
            <span className="font-semibold">Workflow saved successfully!</span>
          </div>
          <button
            onClick={() => setTestModalOpen(true)}
            className="font-bold underline hover:text-emerald-900"
          >
            Run test now →
          </button>
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
          <AlertCircle size={16} className="text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Visual Workflow Canvas Diagram at Top */}
      <div className="p-6 rounded-3xl bg-white border border-slate-200/80 shadow-xs">
        <div className="flex items-center justify-between mb-4">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
            Live Flow Visualizer
          </span>
          <div className="flex items-center gap-2">
            <span className={`w-2 h-2 rounded-full ${enabled ? 'bg-emerald-500' : 'bg-slate-300'}`} />
            <span className="text-xs text-slate-500">{enabled ? 'Status: Active' : 'Status: Paused'}</span>
          </div>
        </div>

        {/* Node Flow Connectors */}
        <div className="flex flex-col md:flex-row items-center justify-center gap-3 md:gap-6 py-2">
          {/* Trigger Node */}
          <div
            onClick={() => setCurrentStep(2)}
            className="w-full md:w-64 p-4 rounded-2xl border-2 border-indigo-200 bg-indigo-50/40 hover:border-indigo-400 transition-all cursor-pointer shadow-xs text-left group"
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 bg-indigo-100 px-2 py-0.5 rounded-md">
                1. TRIGGER
              </span>
              <span className="text-[11px] text-slate-400 group-hover:text-indigo-600 font-medium">Edit</span>
            </div>
            <div className="flex items-center gap-3">
              <AppIcon app={selectedTriggerApp} size="md" />
              <div className="truncate">
                <h4 className="font-bold text-slate-900 text-sm truncate">
                  {formatAppName(selectedTriggerApp)}
                </h4>
                <p className="text-xs text-slate-500 truncate">{selectedTriggerEvent}</p>
              </div>
            </div>
          </div>

          {/* Connection arrow */}
          <div className="flex items-center justify-center text-slate-300">
            <ArrowRight size={24} className="hidden md:block text-slate-400" />
            <ArrowDown size={24} className="md:hidden text-slate-400" />
          </div>

          {/* Optional Filter/Condition Node */}
          <div
            onClick={() => setCurrentStep(3)}
            className={`w-full md:w-56 p-4 rounded-2xl border-2 transition-all cursor-pointer shadow-xs text-left group ${
              conditions.length > 0
                ? 'border-purple-200 bg-purple-50/40 hover:border-purple-400'
                : 'border-dashed border-slate-200 bg-slate-50/60 hover:border-slate-300'
            }`}
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-purple-700 bg-purple-100 px-2 py-0.5 rounded-md">
                2. CONDITIONS
              </span>
              <span className="text-[11px] text-slate-400 group-hover:text-purple-600 font-medium">
                {conditions.length > 0 ? `${conditions.length} ${conditions.length === 1 ? 'rule' : 'rules'}` : 'None'}
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-purple-100 text-purple-600 flex items-center justify-center">
                <Sliders size={16} />
              </div>
              <div className="truncate">
                <h4 className="font-bold text-slate-800 text-xs">
                  {conditions.length > 0 ? 'Custom Filters' : 'Optional Filter'}
                </h4>
                <p className="text-[11px] text-slate-500 truncate">
                  {conditions.length > 0 ? `${conditions[0].field} ${conditions[0].operator}` : 'Pass all events'}
                </p>
              </div>
            </div>
          </div>

          {/* Connection arrow */}
          <div className="flex items-center justify-center text-slate-300">
            <ArrowRight size={24} className="hidden md:block text-slate-400" />
            <ArrowDown size={24} className="md:hidden text-slate-400" />
          </div>

          {/* Action Node */}
          <div
            onClick={() => setCurrentStep(4)}
            className="w-full md:w-64 p-4 rounded-2xl border-2 border-emerald-200 bg-emerald-50/40 hover:border-emerald-400 transition-all cursor-pointer shadow-xs text-left group"
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-md">
                3. ACTION
              </span>
              <span className="text-[11px] text-slate-400 group-hover:text-emerald-600 font-medium">Edit</span>
            </div>
            <div className="flex items-center gap-3">
              <AppIcon app={selectedActionApp} size="md" />
              <div className="truncate">
                <h4 className="font-bold text-slate-900 text-sm truncate">
                  {formatAppName(selectedActionApp)}
                </h4>
                <p className="text-xs text-slate-500 truncate">{currentActionLabel}</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Stepper Wizard Progress Tabs */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        {stepsList.map((step) => {
          const isActive = currentStep === step.number;
          const isCompleted = currentStep > step.number;

          return (
            <button
              key={step.number}
              onClick={() => setCurrentStep(step.number)}
              className={`p-3 rounded-2xl border text-left transition-all ${
                isActive
                  ? 'border-brand-500 bg-white ring-2 ring-brand-100 shadow-sm'
                  : isCompleted
                  ? 'border-slate-200 bg-white hover:border-slate-300'
                  : 'border-slate-200 bg-slate-50/60 opacity-70 hover:opacity-100'
              }`}
            >
              <div className="flex items-center gap-2 mb-1">
                <span
                  className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold ${
                    isActive
                      ? 'bg-brand-600 text-white'
                      : isCompleted
                      ? 'bg-emerald-500 text-white'
                      : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {isCompleted ? '✓' : step.number}
                </span>
                <span className="text-xs font-bold text-slate-800 truncate">{step.title}</span>
              </div>
              <p className="text-[10px] text-slate-500 truncate">{step.desc}</p>
            </button>
          );
        })}
      </div>

      {/* Step Content Area */}
      <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200/80 shadow-xs">
        {/* STEP 1: Workflow Details */}
        {currentStep === 1 && (
          <div className="space-y-6 max-w-2xl">
            <div>
              <h3 className="text-lg font-bold text-slate-900 mb-1">Step 1 – Workflow Details</h3>
              <p className="text-xs text-slate-500">
                Give your automation an identifiable name and purpose.
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                  Workflow Name *
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (error && e.target.value.trim()) setError(null);
                  }}
                  placeholder="e.g. Email to Slack Notification"
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-brand-500 text-sm font-semibold text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                  Description (Optional)
                </label>
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={3}
                  placeholder="Describe what this automation does for your team or workflow..."
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-brand-500 text-sm text-slate-900"
                />
              </div>

              <div className="pt-2 flex items-center justify-between p-4 rounded-2xl bg-slate-50 border border-slate-200">
                <div>
                  <h4 className="text-xs font-bold text-slate-800">Workflow Status</h4>
                  <p className="text-[11px] text-slate-500">
                    When active, WorkSync will process events triggered by this recipe.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  aria-label="Workflow status"
                  onClick={() => setEnabled(!enabled)}
                  className={`w-12 h-6 flex items-center rounded-full p-1 duration-300 cursor-pointer ${
                    enabled ? 'bg-brand-600 justify-end' : 'bg-slate-300 justify-start'
                  }`}
                >
                  <div className="bg-white w-4 h-4 rounded-full shadow-md" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* STEP 2: Choose Trigger */}
        {currentStep === 2 && (
          <div className="space-y-6">
            <div>
              <h3 className="text-lg font-bold text-slate-900 mb-1">Step 2 – Choose Trigger Application</h3>
              <p className="text-xs text-slate-500">
                Select the service that will initiate this workflow when an event happens.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {triggerAppOptions.map((app) => {
                const isSelected = selectedTriggerApp === app.id;
                return (
                  <div
                    key={app.id}
                    onClick={() => handleSelectTriggerApp(app.id)}
                    className={`p-5 rounded-2xl border-2 cursor-pointer transition-all duration-200 ${
                      isSelected
                        ? 'border-brand-600 bg-brand-50/40 ring-4 ring-brand-100 shadow-sm'
                        : 'border-slate-200 hover:border-slate-300 bg-white hover:shadow-xs'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-3">
                      <AppIcon app={app.id} size="md" />
                      {isSelected && (
                        <CheckCircle2 size={18} className="text-brand-600" />
                      )}
                    </div>
                    <h4 className="font-bold text-slate-900 text-sm mb-1">{app.name}</h4>
                    <p className="text-xs text-slate-500 mb-3">{app.description}</p>
                    <div className="flex flex-wrap gap-1">
                      {app.events.slice(0, 2).map((ev, i) => (
                        <span key={i} className="text-[10px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded-md font-medium">
                          {ev}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* STEP 3: Configure Trigger */}
        {currentStep === 3 && (
          <div className="space-y-6 max-w-2xl">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <AppIcon app={selectedTriggerApp} size="sm" />
                <h3 className="text-lg font-bold text-slate-900">
                  Step 3 – Configure {formatAppName(selectedTriggerApp)} Trigger
                </h3>
              </div>
              <p className="text-xs text-slate-500">
                Configure event listeners and optional filtering criteria for this trigger.
              </p>
            </div>

            {/* Event selector */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                Trigger Event *
              </label>
              <select
                value={selectedTriggerEvent}
                onChange={(e) => setSelectedTriggerEvent(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-brand-500 text-sm font-medium text-slate-900"
              >
                {triggerAppOptions
                  .find((a) => a.id === selectedTriggerApp)
                  ?.events.map((ev, i) => (
                    <option key={i} value={ev}>
                      {ev}
                    </option>
                  ))}
              </select>
            </div>

            {/* App specific parameter fields */}
            {selectedTriggerApp === 'gmail' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Email Account Address
                  </label>
                  <input
                    type="email"
                    value={triggerParams.emailAddress || ''}
                    onChange={(e) =>
                      setTriggerParams({ ...triggerParams, emailAddress: e.target.value })
                    }
                    placeholder="notifications@company.com"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-brand-500 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Optional Subject Filter
                  </label>
                  <input
                    type="text"
                    value={triggerParams.subjectFilter || ''}
                    onChange={(e) =>
                      setTriggerParams({ ...triggerParams, subjectFilter: e.target.value })
                    }
                    placeholder="e.g. Quarterly, Urgent, Invoice"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-brand-500 text-sm"
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    Only emails with this keyword in the subject line will trigger the workflow.
                  </p>
                </div>
              </div>
            )}

            {selectedTriggerApp === 'google_sheets' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Spreadsheet ID
                  </label>
                  <input
                    type="text"
                    value={triggerParams.spreadsheetId || ''}
                    onChange={(e) =>
                      setTriggerParams({ ...triggerParams, spreadsheetId: e.target.value })
                    }
                    placeholder="1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Sheet Name
                  </label>
                  <input
                    type="text"
                    value={triggerParams.sheetName || 'Sheet1'}
                    onChange={(e) =>
                      setTriggerParams({ ...triggerParams, sheetName: e.target.value })
                    }
                    placeholder="Sheet1"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
              </div>
            )}

            {selectedTriggerApp === 'google_forms' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                  Google Form ID
                </label>
                <input
                  type="text"
                  value={triggerParams.formId || ''}
                  onChange={(e) => setTriggerParams({ ...triggerParams, formId: e.target.value })}
                  placeholder="e.g. 1FAIpQLSc-8k..."
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                />
              </div>
            )}

            {(selectedTriggerApp === 'github' || selectedTriggerApp === 'notion') && (
              <label className="block space-y-2 text-xs font-semibold text-slate-700">
                <span>{selectedTriggerApp === 'github' ? 'Repository (owner/name)' : 'Notion database ID'}</span>
                <input
                  value={selectedTriggerApp === 'github' ? triggerParams.repo || '' : triggerParams.databaseId || ''}
                  onChange={event => setTriggerParams({ ...triggerParams, [selectedTriggerApp === 'github' ? 'repo' : 'databaseId']: event.target.value })}
                  placeholder={selectedTriggerApp === 'github' ? 'owner/repository' : 'Enter the shared database ID'}
                  className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-normal"
                />
              </label>
            )}

            {simulatedTriggers.has(selectedTriggerApp) && (
              <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">This trigger is available in the test runner. Use a WorkSync webhook for authenticated inbound events.</p>
            )}

            {selectedTriggerApp === 'webhook' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Generated Live Webhook URL
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      readOnly
                      value={webhookUrl}
                      className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono text-slate-800"
                    />
                    <button
                      type="button"
                      onClick={handleCopyWebhookUrl}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 shrink-0"
                    >
                      {copiedWebhook ? <Check size={14} /> : <Copy size={14} />}
                      <span>{copiedWebhook ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">
                    Send HTTP POST requests with JSON body to this endpoint to execute this workflow in real time.
                  </p>
                </div>

                <div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    <Key size={13} className="text-brand-600" />
                    <span>Webhook Authentication Secret</span>
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      readOnly
                      value={webhookSecret || (isEditing ? 'No secret generated' : 'Generated automatically on save')}
                      placeholder="Secret generated upon saving workflow"
                      className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono text-slate-800"
                    />
                    <button
                      type="button"
                      disabled={!webhookSecret}
                      onClick={handleCopySecret}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
                    >
                      {copiedSecret ? <Check size={14} /> : <Copy size={14} />}
                      <span>{copiedSecret ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">
                    Secure your endpoint by passing this secret in the <code className="text-slate-600 bg-slate-100 px-1 py-0.5 rounded">X-WorkSync-Secret</code> header, via HMAC-SHA256 signature in <code className="text-slate-600 bg-slate-100 px-1 py-0.5 rounded">X-WorkSync-Signature</code>, or as <code className="text-slate-600 bg-slate-100 px-1 py-0.5 rounded">?secret=</code> query parameter.
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-900 text-slate-200 p-4">
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <Terminal size={14} className="text-brand-400" />
                      <span className="text-xs font-semibold tracking-wide text-slate-300">Quick Test cURL Command</span>
                    </div>
                    <button
                      type="button"
                      onClick={handleCopyCurl}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-700 text-[11px] font-medium transition-colors"
                    >
                      {copiedCurl ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                      <span>{copiedCurl ? 'Copied' : 'Copy cURL'}</span>
                    </button>
                  </div>
                  <pre className="text-[11px] font-mono overflow-x-auto whitespace-pre p-2 bg-slate-950/60 rounded-lg text-emerald-400">
{`curl -X POST "${webhookUrl}" \\
  -H "Content-Type: application/json" \\
  -H "X-WorkSync-Secret: ${webhookSecret || 'whsec_your_secret_here'}" \\
  -d '{"event": "lead.created", "email": "user@example.com"}'`}
                  </pre>
                </div>
              </div>
            )}

            {selectedTriggerApp === 'schedule' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                  Execution Frequency
                </label>
                <select
                  value={triggerParams.frequency || 'every_hour'}
                  onChange={(e) => setTriggerParams({ ...triggerParams, frequency: e.target.value })}
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-sm"
                >
                  <option value="every_15_mins">Every 15 Minutes</option>
                  <option value="every_hour">Every Hour</option>
                  <option value="every_day">Daily at 09:00 UTC</option>
                  <option value="every_week">Weekly (Mondays at 09:00 UTC)</option>
                </select>
              </div>
            )}

            {selectedTriggerApp === 'airtable' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Airtable Base ID *
                  </label>
                  <input
                    type="text"
                    value={triggerParams.baseId || ''}
                    onChange={(e) => setTriggerParams({ ...triggerParams, baseId: e.target.value })}
                    placeholder="app..."
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                  <p className="text-[11px] text-slate-400 mt-1">Found in your Airtable URL after airtable.com/</p>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Table Name *
                  </label>
                  <input
                    type="text"
                    value={triggerParams.tableName || 'Leads'}
                    onChange={(e) => setTriggerParams({ ...triggerParams, tableName: e.target.value })}
                    placeholder="Leads or Tasks"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
              </div>
            )}

            {selectedTriggerApp === 'stripe' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Currency Filter
                  </label>
                  <input
                    type="text"
                    value={triggerParams.currency || 'usd'}
                    onChange={(e) => setTriggerParams({ ...triggerParams, currency: e.target.value })}
                    placeholder="usd, eur, gbp"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm uppercase font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Minimum Charge Amount ($)
                  </label>
                  <input
                    type="number"
                    value={triggerParams.minAmount ?? 0}
                    onChange={(e) => setTriggerParams({ ...triggerParams, minAmount: Number(e.target.value) })}
                    placeholder="0"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
              </div>
            )}

            {/* Optional Condition Filters */}
            <div className="pt-4 border-t border-slate-100">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h4 className="text-xs font-bold text-slate-800">Optional Condition Filters</h4>
                  <p className="text-[11px] text-slate-500">Only proceed if conditions evaluate to true</p>
                </div>
                <button
                  type="button"
                  onClick={addCondition}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-semibold hover:bg-indigo-100"
                >
                  <Plus size={13} />
                  Add Filter
                </button>
              </div>

              {conditions.length === 0 ? (
                <p className="text-xs text-slate-400 italic bg-slate-50 p-3 rounded-xl border border-slate-100">
                  No filters applied. Every event captured by this trigger will proceed to the action step.
                </p>
              ) : (
                <div className="space-y-2">
                  {conditions.map((cond, idx) => (
                    <div key={idx} className="flex items-center gap-2 bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                      <input
                        type="text"
                        value={cond.field}
                        onChange={(e) => updateCondition(idx, 'field', e.target.value)}
                        placeholder="field (e.g. trigger.subject)"
                        className="flex-1 px-2.5 py-1.5 bg-white rounded-lg border border-slate-200 text-xs font-mono"
                      />
                      <select
                        aria-label="Condition operator"
                        value={cond.operator}
                        onChange={(e) => updateCondition(idx, 'operator', e.target.value)}
                        className="px-2.5 py-1.5 bg-white rounded-lg border border-slate-200 text-xs font-medium"
                      >
                        <option value="contains">contains</option>
                        <option value="equals">equals</option>
                        <option value="not_contains">does not contain</option>
                        <option value="greater_than">greater than</option>
                        <option value="less_than">less than</option>
                        <option value="exists">exists</option>
                      </select>
                      <input
                        type="text"
                        aria-label="Condition value"
                        value={cond.value}
                        disabled={cond.operator === 'exists'}
                        onChange={(e) => updateCondition(idx, 'value', e.target.value)}
                        placeholder={cond.operator === 'exists' ? 'not required' : 'match value'}
                        className="flex-1 px-2.5 py-1.5 bg-white rounded-lg border border-slate-200 text-xs disabled:bg-slate-100 disabled:text-slate-400"
                      />
                      <button
                        type="button"
                        aria-label={`Remove filter ${idx + 1}`}
                        onClick={() => removeCondition(idx)}
                        className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* STEP 4: Choose Action */}
        {currentStep === 4 && (
          <div className="space-y-6">
            <div>
              <h3 className="text-lg font-bold text-slate-900 mb-1">Step 4 – Choose Action Application</h3>
              <p className="text-xs text-slate-500">
                Select where WorkSync should deliver data when the trigger fires.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {actionAppOptions.map((app) => {
                const isSelected = selectedActionApp === app.id;
                return (
                  <div
                    key={app.id}
                    onClick={() => handleSelectActionApp(app.id)}
                    className={`p-5 rounded-2xl border-2 cursor-pointer transition-all duration-200 ${
                      isSelected
                        ? 'border-emerald-600 bg-emerald-50/40 ring-4 ring-emerald-100 shadow-sm'
                        : 'border-slate-200 hover:border-slate-300 bg-white hover:shadow-xs'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-3">
                      <AppIcon app={app.id} size="md" />
                      {isSelected && (
                        <CheckCircle2 size={18} className="text-emerald-600" />
                      )}
                    </div>
                    <h4 className="font-bold text-slate-900 text-sm mb-1">{app.name}</h4>
                    <p className="text-xs text-slate-500 mb-3">{app.description}</p>
                    <div className="flex flex-wrap gap-1">
                      {app.actions.map((act, i) => (
                        <span key={i} className="text-[10px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded-md font-medium">
                          {act}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* STEP 5: Configure Action */}
        {currentStep === 5 && (
          <div className="space-y-6 max-w-2xl">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <AppIcon app={selectedActionApp} size="sm" />
                <h3 className="text-lg font-bold text-slate-900">
                  Step 5 – Configure {formatAppName(selectedActionApp)} Action
                </h3>
              </div>
              <p className="text-xs text-slate-500">
                Fill in the payload parameters and insert dynamic trigger variables.
              </p>
            </div>

            {/* Action selector */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                Action Type *
              </label>
              <select
                value={selectedActionType}
                onChange={(e) => setSelectedActionType(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-brand-500 text-sm font-medium text-slate-900"
              >
                {!currentActions.some(option => actionId(option) === selectedActionType) &&
                  <option value={selectedActionType} disabled>{selectedActionType} (unsupported)</option>}
                {currentActions.map(act => (
                    <option key={act} value={actionId(act)}>
                      {act}
                    </option>
                  ))}
              </select>
            </div>

            {/* Dynamic variable pill inserter */}
            <div className="p-3.5 rounded-2xl bg-indigo-50/60 border border-indigo-100">
              <span className="text-xs font-bold text-indigo-900 flex items-center gap-1.5 mb-2">
                <Sparkles size={14} className="text-indigo-600" />
                Insert Dynamic Trigger Variables:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {[
                  'respondentEmail',
                  'answers',
                  'submittedAt',
                  'sender',
                  'subject',
                  'body',
                  'timestamp',
                ].map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => insertVariableTag(tag)}
                    className="px-2.5 py-1 rounded-lg bg-white border border-indigo-200 text-indigo-700 text-xs font-mono font-medium hover:bg-indigo-50 transition-colors shadow-2xs"
                  >
                    +{`{{trigger.${tag}}}`}
                  </button>
                ))}
              </div>
            </div>

            {/* App specific Action fields */}
            {selectedActionApp === 'slack' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Channel *
                  </label>
                  <input
                    type="text"
                    value={actionParams.channel || '#general'}
                    onFocus={() => setLastFocusedField('channel')}
                    onChange={(e) => setActionParams({ ...actionParams, channel: e.target.value })}
                    placeholder="#general or #alerts"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-medium"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Message Content *
                  </label>
                  <textarea
                    rows={4}
                    value={actionParams.message || ''}
                    onFocus={() => setLastFocusedField('message')}
                    onChange={(e) => setActionParams({ ...actionParams, message: e.target.value })}
                    placeholder="New notification from {{trigger.sender}}: {{trigger.subject}}"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                </div>
              </div>
            )}

            {selectedActionApp === 'gmail' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Recipient Email *
                  </label>
                  <input
                    type="text"
                    value={actionParams.recipient || ''}
                    onChange={(e) => setActionParams({ ...actionParams, recipient: e.target.value })}
                    placeholder="{{trigger.email}} or recipient@company.com"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Subject *
                  </label>
                  <input
                    type="text"
                    value={actionParams.subject || ''}
                    onChange={(e) => setActionParams({ ...actionParams, subject: e.target.value })}
                    placeholder="WorkSync Alert: {{trigger.subject}}"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Message Body *
                  </label>
                  <textarea
                    rows={4}
                    value={actionParams.message || ''}
                    onChange={(e) => setActionParams({ ...actionParams, message: e.target.value })}
                    placeholder="Dear Team, {{trigger.snippet}}"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                </div>
              </div>
            )}

            {selectedActionApp === 'google_sheets' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Google Spreadsheet ID *
                  </label>
                  <input
                    type="text"
                    value={actionParams.spreadsheetId || ''}
                    onChange={(e) => setActionParams({ ...actionParams, spreadsheetId: e.target.value })}
                    placeholder="1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Sheet Name *
                  </label>
                  <input
                    type="text"
                    value={actionParams.sheetName || 'Sheet1'}
                    onChange={(e) => setActionParams({ ...actionParams, sheetName: e.target.value })}
                    placeholder="Sheet1"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Row Columns (One per line)
                  </label>
                  <textarea
                    rows={4}
                    value={actionParams.columns || ''}
                    onChange={(e) => setActionParams({ ...actionParams, columns: e.target.value })}
                    placeholder="{{trigger.respondentEmail}}&#10;{{trigger.submittedAt}}&#10;{{trigger.answers}}"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    Enter values to append as cells in the row. Line 1 = Col A, Line 2 = Col B, etc.
                  </p>
                </div>
              </div>
            )}

            {selectedActionApp === 'discord' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Channel ID / Name *
                  </label>
                  <input
                    type="text"
                    value={actionParams.channelId || ''}
                    onChange={(e) => setActionParams({ ...actionParams, channelId: e.target.value })}
                    placeholder="general-alerts"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Message Content *
                  </label>
                  <textarea
                    rows={4}
                    value={actionParams.message || ''}
                    onChange={(e) => setActionParams({ ...actionParams, message: e.target.value })}
                    placeholder="🚀 Dispatch: {{trigger.subject}}"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                </div>
              </div>
            )}

            {selectedActionApp === 'teams' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Channel or Group Name *
                  </label>
                  <input
                    type="text"
                    value={actionParams.channel || 'General'}
                    onChange={(e) => setActionParams({ ...actionParams, channel: e.target.value })}
                    placeholder="General or Announcements"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Message / Adaptive Card *
                  </label>
                  <textarea
                    rows={4}
                    value={actionParams.message || ''}
                    onChange={(e) => setActionParams({ ...actionParams, message: e.target.value })}
                    placeholder="System Alert: {{trigger.subject}}"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                </div>
              </div>
            )}

            {selectedActionApp === 'openai' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    AI Model
                  </label>
                  <select
                    value={actionParams.model || 'gpt-4o-mini'}
                    onChange={(e) => setActionParams({ ...actionParams, model: e.target.value })}
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-sm"
                  >
                    <option value="gpt-4o-mini">GPT-4o Mini (Fast & Cost-Efficient)</option>
                    <option value="gpt-4o">GPT-4o (State of the art Omnimodal)</option>
                    <option value="gpt-3.5-turbo">GPT-3.5 Turbo (Legacy standard)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    System Instructions (Optional)
                  </label>
                  <input
                    type="text"
                    value={actionParams.systemPrompt || ''}
                    onChange={(e) => setActionParams({ ...actionParams, systemPrompt: e.target.value })}
                    placeholder="e.g. You are a professional customer support executive."
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Prompt / Instructions *
                  </label>
                  <textarea
                    rows={4}
                    value={actionParams.prompt || ''}
                    onChange={(e) => setActionParams({ ...actionParams, prompt: e.target.value })}
                    placeholder="Draft a thank you reply for {{trigger.respondentEmail}}: {{trigger.answers}}"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                </div>
              </div>
            )}

            {selectedActionApp === 'telegram' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Telegram Chat ID or @Channel *
                  </label>
                  <input
                    type="text"
                    value={actionParams.chatId || ''}
                    onChange={(e) => setActionParams({ ...actionParams, chatId: e.target.value })}
                    placeholder="@my_channel or -100123456789"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    Send a message to your bot or add the bot as admin in your channel.
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Telegram Message *
                  </label>
                  <textarea
                    rows={4}
                    value={actionParams.message || ''}
                    onChange={(e) => setActionParams({ ...actionParams, message: e.target.value })}
                    placeholder="WorkSync Alert: {{trigger.subject}}"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                </div>
              </div>
            )}

            {selectedActionApp === 'airtable' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Airtable Base ID *
                  </label>
                  <input
                    type="text"
                    value={actionParams.baseId || ''}
                    onChange={(e) => setActionParams({ ...actionParams, baseId: e.target.value })}
                    placeholder="app..."
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Table Name *
                  </label>
                  <input
                    type="text"
                    value={actionParams.tableName || 'Responses'}
                    onChange={(e) => setActionParams({ ...actionParams, tableName: e.target.value })}
                    placeholder="Responses or Contacts"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Primary Record Name
                  </label>
                  <input
                    type="text"
                    value={actionParams.Name || ''}
                    onChange={(e) => setActionParams({ ...actionParams, Name: e.target.value })}
                    placeholder="{{trigger.respondentEmail || trigger.sender}}"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Details / Notes
                  </label>
                  <textarea
                    rows={3}
                    value={actionParams.Notes || ''}
                    onChange={(e) => setActionParams({ ...actionParams, Notes: e.target.value })}
                    placeholder="{{trigger.subject || trigger.body || trigger.answers}}"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                </div>
              </div>
            )}

            {selectedActionApp === 'twilio' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Recipient Phone Number (To) *
                  </label>
                  <input
                    type="tel"
                    value={actionParams.to || ''}
                    onChange={(e) => setActionParams({ ...actionParams, to: e.target.value })}
                    placeholder="+1234567890"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                  <p className="text-[11px] text-slate-400 mt-1">Must include country code (e.g. +1 for US)</p>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    SMS Message Body *
                  </label>
                  <textarea
                    rows={4}
                    value={actionParams.message || ''}
                    onChange={(e) => setActionParams({ ...actionParams, message: e.target.value })}
                    placeholder="WorkSync notification: {{trigger.subject || trigger.event}}"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                </div>
              </div>
            )}

            {selectedActionApp === 'stripe' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Customer Email *
                  </label>
                  <input
                    type="email"
                    value={actionParams.email || ''}
                    onChange={(e) => setActionParams({ ...actionParams, email: e.target.value })}
                    placeholder="{{trigger.respondentEmail || trigger.email}}"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Customer Full Name
                  </label>
                  <input
                    type="text"
                    value={actionParams.name || ''}
                    onChange={(e) => setActionParams({ ...actionParams, name: e.target.value })}
                    placeholder="{{trigger.sender || trigger.name}}"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Description / Metadata
                  </label>
                  <input
                    type="text"
                    value={actionParams.description || ''}
                    onChange={(e) => setActionParams({ ...actionParams, description: e.target.value })}
                    placeholder="Created via WorkSync Form Workflow"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
              </div>
            )}

            {selectedActionApp === 'github' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Repository (owner/repo) *
                  </label>
                  <input
                    type="text"
                    value={actionParams.repo || ''}
                    onChange={(e) => setActionParams({ ...actionParams, repo: e.target.value })}
                    placeholder="octocat/Hello-World"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Issue Title *
                  </label>
                  <input
                    type="text"
                    value={actionParams.title || ''}
                    onChange={(e) => setActionParams({ ...actionParams, title: e.target.value })}
                    placeholder="Issue: {{trigger.subject}}"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-medium"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Issue Body Description
                  </label>
                  <textarea
                    rows={4}
                    value={actionParams.body || ''}
                    onChange={(e) => setActionParams({ ...actionParams, body: e.target.value })}
                    placeholder="Automated task logged from {{trigger.sender}}: {{trigger.body}}"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                </div>
              </div>
            )}

            {selectedActionApp === 'notion' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Database ID *
                  </label>
                  <input
                    type="text"
                    value={actionParams.databaseId || ''}
                    onChange={(e) => setActionParams({ ...actionParams, databaseId: e.target.value })}
                    placeholder="Enter Notion Database UUID"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Page Title *
                  </label>
                  <input
                    type="text"
                    value={actionParams.title || ''}
                    onChange={(e) => setActionParams({ ...actionParams, title: e.target.value })}
                    placeholder="WorkSync: {{trigger.subject}}"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
              </div>
            )}

            {(selectedActionApp === 'linear' || selectedActionApp === 'todoist') && (
              <div className="space-y-4">
                <ConnectorDestinationField key={selectedActionApp} app={selectedActionApp} sandbox={Boolean(user?.demoExpiresAt)}
                  value={selectedActionApp === 'linear' ? actionParams.teamId || '' : actionParams.projectId || ''}
                  onChange={value => setActionParams(previous => ({ ...previous, [selectedActionApp === 'linear' ? 'teamId' : 'projectId']: value }))} />
                <label className="block space-y-1 text-xs font-semibold text-slate-700">
                  <span>{selectedActionApp === 'linear' ? 'Issue title' : 'Task content'}</span>
                  <input value={selectedActionApp === 'linear' ? actionParams.title || '' : actionParams.content || ''}
                    onChange={event => setActionParams({ ...actionParams, [selectedActionApp === 'linear' ? 'title' : 'content']: event.target.value })}
                    className="w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm" />
                </label>
                <label className="block space-y-1 text-xs font-semibold text-slate-700">
                  <span>Description (optional)</span>
                  <textarea rows={4} value={actionParams.description || ''}
                    onChange={event => setActionParams({ ...actionParams, description: event.target.value })}
                    className="w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm" />
                </label>
              </div>
            )}

            {selectedActionApp === 'webhook' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Endpoint URL *
                  </label>
                  <input
                    type="url"
                    value={actionParams.url || ''}
                    onChange={(e) => setActionParams({ ...actionParams, url: e.target.value })}
                    placeholder="https://api.yourdomain.com/v1/webhook"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    HTTP Method
                  </label>
                  <select
                    value={actionParams.method || 'POST'}
                    onChange={(e) => setActionParams({ ...actionParams, method: e.target.value })}
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-sm"
                  >
                    <option value="POST">POST</option>
                    <option value="PUT">PUT</option>
                    <option value="PATCH">PATCH</option>
                    <option value="GET">GET</option>
                    <option value="DELETE">DELETE</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Request Payload Body (JSON or Text)
                  </label>
                  <textarea
                    rows={4}
                    value={actionParams.body || ''}
                    onChange={(e) => setActionParams({ ...actionParams, body: e.target.value })}
                    placeholder='{"email": "{{trigger.respondentEmail}}", "event": "form.submitted"}'
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {/* STEP 6: Review & Test */}
        {currentStep === 6 && (
          <div className="space-y-8 max-w-3xl">
            <div>
              <h3 className="text-lg font-bold text-slate-900 mb-1">Step 6 – Review & Test Workflow</h3>
              <p className="text-xs text-slate-500">
                Confirm your automation mapping before activating.
              </p>
            </div>

            {/* Visual Summary Card */}
            <div className="p-6 rounded-2xl bg-slate-50 border border-slate-200 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-200">
                <div>
                  <h4 className="text-base font-bold text-slate-900">{name}</h4>
                  <p className="text-xs text-slate-500">{description || 'No description provided'}</p>
                </div>
                <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
                  enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'
                }`}>
                  {simulatedTriggers.has(selectedTriggerApp) ? 'Simulation only' : enabled ? 'Active on Save' : 'Paused on Save'}
                </span>
              </div>

              {/* Connected Summary */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-white border border-slate-200">
                  <div className="flex items-center gap-2 mb-2">
                    <AppIcon app={selectedTriggerApp} size="sm" />
                    <span className="text-xs font-bold text-slate-800">Trigger: {selectedTriggerApp.toUpperCase()}</span>
                  </div>
                  <p className="text-xs text-slate-600 font-medium">{selectedTriggerEvent}</p>
                  <pre className="mt-2 p-2 bg-slate-50 text-[11px] rounded text-slate-600 font-mono overflow-x-auto">
                    {JSON.stringify(triggerParams, null, 2)}
                  </pre>
                </div>

                <div className="p-4 rounded-xl bg-white border border-slate-200">
                  <div className="flex items-center gap-2 mb-2">
                    <AppIcon app={selectedActionApp} size="sm" />
                    <span className="text-xs font-bold text-slate-800">Action: {selectedActionApp.toUpperCase()}</span>
                  </div>
                  <p className="text-xs text-slate-600 font-medium">{currentActionLabel}</p>
                  <pre className="mt-2 p-2 bg-slate-50 text-[11px] rounded text-slate-600 font-mono overflow-x-auto">
                    {JSON.stringify(actionParams, null, 2)}
                  </pre>
                </div>
              </div>

              {/* Conditions summary */}
              {conditions.length > 0 && (
                <div className="p-3 bg-purple-50 rounded-xl border border-purple-100 text-xs text-purple-900 space-y-1">
                  <strong className="block">
                    {conditions.length === 1 ? 'Filter Active:' : `Filters Active (${conditions.length}):`}
                  </strong>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {conditions.map((c, idx) => (
                      <li key={idx}>
                        Proceed only when <code className="font-mono">{c.field}</code>{' '}
                        <strong>{c.operator.replace('_', ' ')}</strong>
                        {c.operator !== 'exists' ? <> &quot;{c.value}&quot;</> : null}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {/* Review Action Buttons */}
            <div className="flex flex-col sm:flex-row items-center gap-4">
              <button
                type="button"
                onClick={handleSaveWorkflow}
                disabled={isSaving}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-sm shadow-md transition-all active:scale-95 disabled:opacity-70"
              >
                {isSaving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                <span>Save Workflow</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (savedWorkflow) {
                    setTestModalOpen(true);
                  } else {
                    handleSaveWorkflow().then(() => setTestModalOpen(true));
                  }
                }}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-700 hover:to-indigo-700 text-white font-bold text-sm shadow-lg shadow-brand-500/25 transition-all active:scale-95"
              >
                <Play size={16} fill="currentColor" />
                <span>Test Workflow Simulation</span>
              </button>
            </div>
          </div>
        )}

        {/* Wizard Footer Step Navigation */}
        <div className="mt-10 pt-6 border-t border-slate-100 flex items-center justify-between">
          <button
            type="button"
            disabled={currentStep === 1}
            onClick={() => setCurrentStep((prev) => Math.max(prev - 1, 1))}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-40 disabled:pointer-events-none"
          >
            <ArrowLeft size={14} />
            Previous Step
          </button>

          {currentStep < 6 ? (
            <button
              type="button"
              onClick={() => setCurrentStep((prev) => Math.min(prev + 1, 6))}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold shadow-sm transition-all"
            >
              <span>Next Step</span>
              <ArrowRight size={14} />
            </button>
          ) : (
            <Link
              to="/workflows"
              className="inline-flex items-center gap-1.5 text-xs font-bold text-brand-600 hover:text-brand-700"
            >
              Go to all workflows <ArrowRight size={14} />
            </Link>
          )}
        </div>
      </div>

      {/* Test Execution Modal */}
      <ExecutionTestModal
        isOpen={testModalOpen}
        onClose={() => setTestModalOpen(false)}
        workflow={
          savedWorkflow || {
            _id: 'mock_test',
            name,
            description,
            trigger: {
              app: selectedTriggerApp,
              event: selectedTriggerEvent,
              parameters: triggerParams,
            },
            action: {
              app: selectedActionApp,
              action: selectedActionType,
              parameters: actionParams,
            },
            conditions,
            enabled,
            executionCount: 0,
            userId: '',
            createdAt: '',
            updatedAt: '',
          }
        }
      />
    </div>
  );
};
