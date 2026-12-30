const APP_LABELS: Record<string, string> = {
  gmail: 'Gmail',
  google_sheets: 'Google Sheets',
  google_forms: 'Google Forms',
  slack: 'Slack',
  webhook: 'Webhooks',
  webhooks: 'Webhooks',
  schedule: 'Schedule',
  notion: 'Notion',
  discord: 'Discord',
  teams: 'Microsoft Teams',
  github: 'GitHub',
  openai: 'OpenAI',
  telegram: 'Telegram',
  airtable: 'Airtable',
  twilio: 'Twilio',
  stripe: 'Stripe',
  linear: 'Linear',
  todoist: 'Todoist',
};

export const formatAppName = (app?: string): string => {
  if (!app) return 'Unknown';
  const key = app.toLowerCase();
  if (APP_LABELS[key]) return APP_LABELS[key];
  return app
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
};

export const formatEventLabel = (event?: string): string => {
  if (!event) return '';
  if (event.includes(' ')) return event;
  return event
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
};
