import { Request, Response, NextFunction } from 'express';
import { Integration, IIntegration } from '../models/Integration';
import { User } from '../models/User';
import { LEGACY_DEMO_EMAIL } from '../services/demoPolicy';
import { AuthRequest } from '../middleware/auth';
import { IntegrationError, invalidConfig } from '../integrations/errors';
import { getApiKey, readApiKey } from '../integrations/credentials';
import { listLinearTeams } from '../integrations/linear';
import { listTodoistProjects } from '../integrations/todoist';
import { assertHttpUrl } from '../integrations/http';
import { SLACK_HOST } from '../integrations/slack';
import { DISCORD_HOST } from '../integrations/discord';
import { TEAMS_HOST } from '../integrations/teams';
import {
  STATE_COOKIE,
  buildAuthUrl,
  createState,
  exchangeCode,
  isOAuthApp,
  sanitizeReturnTo,
  verifyState,
} from '../integrations/oauth';

// Catalog of supported WorkSync apps and metadata
export const APP_CATALOG = [
  {
    id: 'gmail',
    name: 'Gmail',
    category: 'Communication',
    icon: 'Mail',
    color: '#EA4335',
    description: 'Trigger workflows from incoming emails and automatically send personalized emails.',
    triggers: [
      { id: 'new_email', name: 'New Email', description: 'Triggers when a new email arrives matching filters' },
      { id: 'new_attachment', name: 'New Attachment', description: 'Triggers when an email with attachment is received' },
    ],
    actions: [
      { id: 'send_email', name: 'Send Email', description: 'Sends an email to specified recipients' },
    ],
  },
  {
    id: 'slack',
    name: 'Slack',
    category: 'Team Chat',
    icon: 'MessageSquare',
    color: '#4A154B',
    description: 'Post automated notifications to public channels, private groups, or direct messages.',
    triggers: [],
    actions: [
      { id: 'send_message', name: 'Send Channel Message', description: 'Posts formatted messages to selected channel' },
    ],
  },
  {
    id: 'google_sheets',
    name: 'Google Sheets',
    category: 'Productivity',
    icon: 'Table',
    color: '#0F9D58',
    description: 'Read rows, insert records, and keep spreadsheets automatically synchronized.',
    triggers: [
      { id: 'new_row', name: 'New Spreadsheet Row', description: 'Triggers when a row is appended to a sheet' },
    ],
    actions: [
      { id: 'add_row', name: 'Add Spreadsheet Row', description: 'Appends data as a new row in a sheet' },
    ],
  },
  {
    id: 'google_forms',
    name: 'Google Forms',
    category: 'Forms & Surveys',
    icon: 'FileText',
    color: '#7248B9',
    description: 'Trigger automated downstream actions whenever a respondent submits a form.',
    triggers: [
      { id: 'new_response', name: 'New Form Response', description: 'Triggers whenever someone submits your form' },
    ],
    actions: [],
  },
  {
    id: 'webhook',
    name: 'Webhooks',
    category: 'Developer Tools',
    icon: 'Webhook',
    color: '#6366F1',
    description: 'Connect any custom application, API, Stripe, GitHub, or Shopify store with instant HTTP payloads.',
    triggers: [
      { id: 'catch_hook', name: 'Catch Webhook', description: 'Wait for incoming HTTP POST/GET requests' },
    ],
    actions: [
      { id: 'send_request', name: 'Custom HTTP Request', description: 'Send JSON payload to any REST endpoint' },
    ],
  },
  {
    id: 'schedule',
    name: 'Schedule by WorkSync',
    category: 'Automation',
    icon: 'Clock',
    color: '#0284C7',
    description: 'Run recurring workflows every minute, hour, day, week, or month like clockwork.',
    triggers: [
      { id: 'every_hour', name: 'Every Hour', description: 'Fires at the top of every hour' },
      { id: 'every_day', name: 'Every Day', description: 'Fires once a day at chosen time' },
      { id: 'every_week', name: 'Every Week', description: 'Fires on specified days of the week' },
    ],
    actions: [],
  },
  {
    id: 'discord',
    name: 'Discord',
    category: 'Community & Chat',
    icon: 'Headphones',
    color: '#5865F2',
    description: 'Send rich embed alerts, community notifications, and bot messages into Discord channels.',
    triggers: [],
    actions: [
      { id: 'send_message', name: 'Send Channel Message', description: 'Posts message via Discord Webhook' },
    ],
  },
  {
    id: 'teams',
    name: 'Microsoft Teams',
    category: 'Communication',
    icon: 'Users',
    color: '#5059C9',
    description: 'Keep enterprise teams aligned by pushing alerts and cards directly into Microsoft Teams channels.',
    triggers: [],
    actions: [
      { id: 'send_message', name: 'Post Teams Message', description: 'Delivers notifications into Teams channel' },
    ],
  },
  {
    id: 'notion',
    name: 'Notion',
    category: 'Productivity',
    icon: 'BookOpen',
    color: '#000000',
    description: 'Create database pages, log tasks, and sync workspaces seamlessly with Notion databases.',
    triggers: [
      { id: 'new_page', name: 'New Database Item', description: 'Triggers when an entry is created in Notion DB' },
    ],
    actions: [
      { id: 'create_page', name: 'Create Database Page', description: 'Inserts a new page with custom properties' },
    ],
  },
  {
    id: 'github',
    name: 'GitHub',
    category: 'Developer Tools',
    icon: 'GitBranch',
    color: '#24292F',
    description: 'Trigger automations on new pull requests, issues, releases, or commits.',
    triggers: [
      { id: 'new_issue', name: 'New Issue Opened', description: 'Triggers when an issue is logged in a repository' },
      { id: 'new_pr', name: 'New Pull Request', description: 'Triggers on PR open or merge' },
    ],
    actions: [
      { id: 'create_issue', name: 'Create Issue', description: 'Opens a new issue in a GitHub repository' },
    ],
  },
  {
    id: 'openai',
    name: 'OpenAI',
    category: 'Artificial Intelligence',
    icon: 'Sparkles',
    color: '#10A37F',
    description: 'Generate text, summarize emails & documents, and analyze sentiment with GPT models.',
    triggers: [],
    actions: [
      { id: 'generate_text', name: 'Generate Text', description: 'Prompts OpenAI ChatGPT to generate or edit content' },
      { id: 'summarize', name: 'Summarize Text', description: 'Creates concise executive bullet points from messages or tickets' },
      { id: 'analyze_sentiment', name: 'Analyze Sentiment', description: 'Evaluates positive, neutral, or negative tonality' },
    ],
  },
  {
    id: 'telegram',
    name: 'Telegram',
    category: 'Communication',
    icon: 'Send',
    color: '#229ED9',
    description: 'Send instant messages, automated alerts, and formatted updates to Telegram channels or group chats.',
    triggers: [],
    actions: [
      { id: 'send_message', name: 'Send Message', description: 'Sends message to Telegram chat or channel' },
    ],
  },
  {
    id: 'airtable',
    name: 'Airtable',
    category: 'Productivity',
    icon: 'Database',
    color: '#FCB400',
    description: 'Create records and trigger automations whenever new entries are added to Airtable bases.',
    triggers: [
      { id: 'new_record', name: 'New Record', description: 'Triggers when a new row is created in Airtable' },
    ],
    actions: [
      { id: 'create_record', name: 'Create Record', description: 'Appends a new record to your Airtable table' },
    ],
  },
  {
    id: 'twilio',
    name: 'Twilio',
    category: 'Communication',
    icon: 'Smartphone',
    color: '#F22F46',
    description: 'Dispatch mission-critical SMS notifications, OTP codes, and customer text alerts anywhere in the world.',
    triggers: [],
    actions: [
      { id: 'send_sms', name: 'Send SMS', description: 'Sends an SMS text message to a phone number' },
    ],
  },
  {
    id: 'stripe',
    name: 'Stripe',
    category: 'Finances & Payments',
    icon: 'CreditCard',
    color: '#635BFF',
    description: 'Trigger workflows from customer charges, payments, and invoices, and automatically create customer profiles.',
    triggers: [
      { id: 'payment_succeeded', name: 'Payment Succeeded', description: 'Triggers when a charge or invoice is paid' },
      { id: 'customer_created', name: 'New Customer', description: 'Triggers when a customer account is created' },
    ],
    actions: [
      { id: 'create_customer', name: 'Create Customer', description: 'Creates a new customer record in Stripe' },
    ],
  },
  {
    id: 'linear', name: 'Linear', category: 'Productivity', icon: 'CircleDot', color: '#5E6AD2',
    description: 'Create issues in an authorized Linear team.', triggers: [],
    actions: [{ id: 'create_issue', name: 'Create Issue', description: 'Create an issue with a title and optional description.' }],
  },
  {
    id: 'todoist', name: 'Todoist', category: 'Productivity', icon: 'ListTodo', color: '#D1453B',
    description: 'Capture tasks in your Todoist Inbox or a project.', triggers: [],
    actions: [{ id: 'create_task', name: 'Create Task', description: 'Create a task with content and an optional description.' }],
  },
];

/** Apps that connect via API key / token instead of OAuth or incoming Webhooks */
export const API_KEY_APPS = ['openai', 'telegram', 'airtable', 'twilio', 'stripe', 'linear', 'todoist'] as const;

/** Apps that need no credentials. */
export const BUILT_IN_APPS = ['webhook', 'schedule'];

const credentialFields = ['apiKey', 'token', 'botToken', 'secretKey', 'authToken'];

function connectionType(appId: string) {
  if (BUILT_IN_APPS.includes(appId)) return 'built-in';
  if (isOAuthApp(appId)) return 'oauth';
  return Object.hasOwn(WEBHOOK_HOSTS, appId) ? 'webhook' : 'credentials';
}

function hasSavedCredentials(integration?: IIntegration): boolean {
  if (!integration?.connected) return false;
  try {
    const data = integration.getAuthData();
    const appId = integration.appId;
    if (isOAuthApp(appId)) return Boolean(data.accessToken || data.refreshToken);
    if (connectionType(appId) === 'webhook') return typeof data.webhookUrl === 'string' && data.webhookUrl.length > 0;
    const key = readApiKey(data, credentialFields);
    return Boolean(key && (appId !== 'twilio' || /^AC[0-9a-f]{32}$/i.test(data.accountSid)));
  } catch {
    return false;
  }
}

function destinationProvider(appId: string) {
  if (appId === 'linear') return listLinearTeams;
  if (appId === 'todoist') return listTodoistProjects;
}

function respondToConnectorError(error: unknown, res: Response, next: NextFunction): void {
  if (!(error instanceof IntegrationError)) return next(error);
  const status = error.code === 'INVALID_CONFIG' ? 400
    : error.code === 'NOT_CONNECTED' ? 409
    : error.code === 'RATE_LIMITED' ? 429
    : error.retryable || error.statusCode === 502 ? 502 : 422;
  res.status(status).json({ success: false, message: error.message });
}

export const getApps = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user?.id;

    // Fetch user's connected integrations from database
    const userIntegrations = await Integration.find({ userId });
    const connectionMap = new Map(userIntegrations.map(integration => [integration.appId, integration]));

    const apps = APP_CATALOG.map((app) => ({
      ...app,
      // Built-in apps need no credentials; everything else is connected only via a stored connection
      connected: BUILT_IN_APPS.includes(app.id) || hasSavedCredentials(connectionMap.get(app.id)),
      connectionType: connectionType(app.id),
    }));

    res.status(200).json({
      success: true,
      apps,
    });
  } catch (error) {
    next(error);
  }
};

const WEBHOOK_HOSTS: Record<string, RegExp> = {
  slack: SLACK_HOST,
  discord: DISCORD_HOST,
  teams: TEAMS_HOST,
};

const frontendBase = (): string => {
  const fe = process.env.FRONTEND_URL?.trim().replace(/\/$/, '');
  if (fe && fe !== 'https://worksync.vercel.app') {
    return fe;
  }
  const origins = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter((o) => Boolean(o) && o !== 'https://worksync.vercel.app');
  if (origins.length > 0) {
    return origins[0];
  }
  return 'https://work-sync-six.vercel.app';
};

export const connectApp = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user?.id;
    const { appId } = req.params;
    const { authData } = req.body;

    const catalogApp = APP_CATALOG.find((a) => a.id === appId);
    if (!catalogApp) {
      res.status(404).json({ success: false, message: 'Application not supported' });
      return;
    }

    // These apps hold real credentials and can only be connected through the OAuth flow
    if (isOAuthApp(appId)) {
      res.status(400).json({
        success: false,
        message: `${catalogApp.name} uses OAuth. Start at GET /api/apps/${appId}/oauth/start`,
      });
      return;
    }

    if (!WEBHOOK_HOSTS[appId] && !(API_KEY_APPS as readonly string[]).includes(appId as any)) {
      res.status(400).json({
        success: false,
        message: `${catalogApp.name} is built in and needs no connection`,
      });
      return;
    }

    let dataToStore: Record<string, unknown>;
    if (WEBHOOK_HOSTS[appId]) {
      try {
        const url = assertHttpUrl(appId, authData?.webhookUrl, {
          hosts: WEBHOOK_HOSTS[appId],
          label: `${catalogApp.name} webhook URL`,
        });
        dataToStore = { webhookUrl: url.toString() }; // store nothing else
      } catch (err) {
        res.status(400).json({ success: false, message: (err as Error).message });
        return;
      }
    } else {
      const apiKey = readApiKey(authData ?? {}, credentialFields);
      if (!apiKey) throw invalidConfig(appId, `Enter a valid ${catalogApp.name} credential`);
      dataToStore = { apiKey };
      if (appId === 'twilio') {
        const accountSid = typeof authData?.accountSid === 'string' ? authData.accountSid.trim() : '';
        if (!/^AC[0-9a-f]{32}$/i.test(accountSid)) throw invalidConfig(appId, 'Enter a valid Twilio Account SID');
        const fromNumber = typeof authData?.fromNumber === 'string' ? authData.fromNumber.trim() : authData?.fromPhone;
        dataToStore = { apiKey, accountSid, fromNumber };
      }
      if (appId === 'telegram' && (typeof authData?.chatId === 'string' || typeof authData?.chatId === 'number')) {
        dataToStore.chatId = authData.chatId;
      }
      // A read-only provider request verifies new workspace connectors before replacing a saved key.
      const provider = destinationProvider(appId);
      if (provider) await provider(apiKey, undefined, 1);
    }

    // Use document.save() (not findOneAndUpdate) so the Integration pre-save hook encrypts authData
    const integration =
      (await Integration.findOne({ userId, appId })) || new Integration({ userId, appId });
    integration.name = catalogApp.name;
    integration.connected = true;
    integration.connectedAt = new Date();
    integration.authData = dataToStore;
    integration.markModified('authData');
    await integration.save();

    res.status(200).json({
      success: true,
      message: destinationProvider(appId) ? `Verified and connected ${catalogApp.name}` : `Saved ${catalogApp.name} connection`,
      integration,
    });
  } catch (error) {
    respondToConnectorError(error, res, next);
  }
};

export const getAppDestinations = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  const { appId } = req.params;
  const provider = destinationProvider(appId);
  if (!provider) {
    res.status(404).json({ success: false, message: 'This connector has no destination picker' });
    return;
  }
  try {
    const key = await getApiKey(req.user!.id, appId);
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
    res.json({ success: true, ...await provider(key, cursor) });
  } catch (error) {
    respondToConnectorError(error, res, next);
  }
};

/**
 * GET /api/apps/:appId/oauth/start (authenticated)
 * Redirects to the provider consent screen. Browsers can't attach a Bearer header to a
 * navigation, so API clients should send `Accept: application/json` (or ?mode=json) to
 * receive { url } and then set window.location themselves.
 */
export const oauthStart = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { appId } = req.params;
    if (!isOAuthApp(appId)) {
      res.status(404).json({ success: false, message: 'This application does not use OAuth' });
      return;
    }

    const candidateReturnTo =
      (typeof req.query.return_to === 'string' ? req.query.return_to : '') ||
      req.headers.origin ||
      (typeof req.headers.referer === 'string' ? req.headers.referer : '');
    const validatedReturnTo = sanitizeReturnTo(candidateReturnTo);

    const { state, nonce } = createState(String(req.user?.id), appId, validatedReturnTo);
    let url: string;
    try {
      url = buildAuthUrl(appId, state);
    } catch (err) {
      if (err instanceof IntegrationError) {
        res.status(503).json({ success: false, message: err.message });
        return;
      }
      throw err;
    }

    // Binds the state to this browser (checked in the callback)
    res.cookie(STATE_COOKIE, nonce, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax', // must survive the top-level redirect back from the provider
      path: '/api/apps',
      maxAge: 10 * 60 * 1000,
    });

    if (req.query.mode === 'json' || req.accepts(['html', 'json']) === 'json') {
      res.status(200).json({ success: true, url });
      return;
    }
    res.redirect(url);
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/apps/:appId/oauth/callback (public: the provider redirects the browser here)
 * Identity comes from the signed state, not a bearer token. Always ends in a redirect to the SPA.
 */
export const oauthCallback = async (req: Request, res: Response): Promise<void> => {
  const { appId } = req.params;
  let targetFrontend = frontendBase();

  const { code, state } = req.query;
  if (typeof state === 'string') {
    try {
      const decoded = verifyState(state, appId, undefined);
      targetFrontend = sanitizeReturnTo(decoded.returnTo) ?? targetFrontend;
    } catch {
      // formal verification below handles invalid states
    }
  }

  const back = (params: Record<string, string>) =>
    res.redirect(`${targetFrontend}/apps?${new URLSearchParams(params)}`);

  try {
    const catalogApp = APP_CATALOG.find((a) => a.id === appId);
    if (!catalogApp || !isOAuthApp(appId)) {
      back({ error: 'unsupported_app' });
      return;
    }

    if (typeof req.query.error === 'string') {
      back({ app: appId, error: 'access_denied' });
      return;
    }
    if (typeof code !== 'string' || typeof state !== 'string') {
      back({ app: appId, error: 'invalid_callback' });
      return;
    }

    const { userId, returnTo } = verifyState(state, appId, req.cookies?.[STATE_COOKIE]);
    targetFrontend = sanitizeReturnTo(returnTo) ?? targetFrontend;
    res.clearCookie(STATE_COOKIE, { path: '/api/apps' });

    if (!await User.exists({ _id: userId, expiresAt: null, email: { $ne: LEGACY_DEMO_EMAIL } })) {
      back({ app: appId, error: 'invalid_account' });
      return;
    }

    const credentials = await exchangeCode(appId, code);

    const integration =
      (await Integration.findOne({ userId, appId })) || new Integration({ userId, appId });
    integration.name = catalogApp.name;
    integration.connected = true;
    integration.connectedAt = new Date();
    integration.authData = credentials; // encrypted by the model's pre-save hook
    integration.markModified('authData');
    await integration.save();

    back({ app: appId, connected: 'true' });
  } catch (error) {
    // IntegrationError messages never contain credentials; anything else is reduced to a generic code
    back({
      app: appId,
      error: error instanceof IntegrationError ? error.message : 'oauth_failed',
    });
  }
};

export const disconnectApp = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user?.id;
    const { appId } = req.params;

    const integration = await Integration.findOneAndUpdate(
      { userId, appId },
      { connected: false, authData: {} }, // drop stored tokens/webhook URLs on disconnect
      { returnDocument: 'after' }
    );

    res.status(200).json({
      success: true,
      message: `Disconnected application`,
      integration,
    });
  } catch (error) {
    next(error);
  }
};
