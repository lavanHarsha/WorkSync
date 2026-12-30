export type TriggerApp = 
  | 'gmail'
  | 'google_sheets'
  | 'google_forms'
  | 'slack'
  | 'webhook'
  | 'schedule'
  | 'notion'
  | 'discord'
  | 'github'
  | 'airtable'
  | 'stripe';

export type ActionApp = 
  | 'slack'
  | 'gmail'
  | 'google_sheets'
  | 'discord'
  | 'teams'
  | 'webhook'
  | 'notion'
  | 'github'
  | 'openai'
  | 'telegram'
  | 'airtable'
  | 'twilio'
  | 'stripe'
  | 'linear'
  | 'todoist';

export const RUN_STATES = ['pending', 'queued', 'running', 'retrying', 'succeeded', 'failed', 'skipped'] as const;
export type RunState = (typeof RUN_STATES)[number];
export type ExecutionStatus = RunState | 'success'; // historical executions

export interface ITriggerConfig {
  app: TriggerApp;
  event: string;
  parameters: Record<string, any>;
  webhookId?: string;
}

export interface IConditionConfig {
  field?: string;
  operator?: 'equals' | 'contains' | 'not_contains' | 'greater_than' | 'less_than' | 'exists';
  value?: string;
}

export interface IActionConfig {
  app: ActionApp;
  action: string;
  parameters: Record<string, any>;
}

export interface IExecutionStepLog {
  step: 'trigger' | 'condition' | 'action';
  title: string;
  status: 'success' | 'failed' | 'skipped';
  message: string;
  timestamp: Date;
  durationMs?: number;
  diff?: TraceDiff;
  data?: any;
}

export interface TraceDiff {
  changes: Array<{ path: string; before?: unknown; after?: unknown }>;
  truncated: boolean;
}
