import { IntegrationError, invalidConfig } from './errors';
import { sendSlackMessage } from './slack';
import { sendDiscordMessage } from './discord';
import { sendTeamsMessage } from './teams';
import { sendWebhookRequest } from './webhook';
import { sendGmail } from './gmail';
import { appendSheetRow } from './googleSheets';
import { createGithubIssue } from './github';
import { createNotionPage } from './notion';
import { generateOpenAIText, summarizeOpenAIText, analyzeOpenAISentiment } from './openai';
import { sendTelegramMessage } from './telegram';
import { createAirtableRecord } from './airtable';
import { sendTwilioSms } from './twilio';
import { createStripeCustomer } from './stripe';
import { createLinearIssue } from './linear';
import { createTodoistTask } from './todoist';
import { normalizeActionId } from './actionId';

export * from './errors';

export interface IntegrationResult {
  message: string;
  data: Record<string, any>;
}

type Handler = (userId: string, params: Record<string, any>, runId?: string) => Promise<IntegrationResult>;

// app -> action id (from APP_CATALOG) -> implementation
const HANDLERS: Record<string, Record<string, Handler>> = {
  slack: { send_message: sendSlackMessage },
  discord: { send_message: sendDiscordMessage },
  teams: { send_message: sendTeamsMessage },
  webhook: { send_request: (_userId, params) => sendWebhookRequest(params) },
  gmail: { send_email: sendGmail },
  google_sheets: { add_row: appendSheetRow },
  github: { create_issue: createGithubIssue },
  notion: { create_page: createNotionPage },
  openai: {
    generate_text: generateOpenAIText,
    summarize: summarizeOpenAIText,
    analyze_sentiment: analyzeOpenAISentiment,
  },
  telegram: { send_message: sendTelegramMessage },
  airtable: { create_record: createAirtableRecord },
  twilio: { send_sms: sendTwilioSms },
  stripe: { create_customer: createStripeCustomer },
  linear: { create_issue: createLinearIssue },
  todoist: { create_task: createTodoistTask },
};

export const hasRealIntegration = (app: string): boolean => Object.hasOwn(HANDLERS, app);
export const hasIntegrationAction = (app: string, action: string): boolean =>
  hasRealIntegration(app) && Object.hasOwn(HANDLERS[app], normalizeActionId(action));

/**
 * Runs a real integration action. Throws IntegrationError on any failure
 * (check `.retryable`); never returns a failure result.
 */
export const executeIntegrationAction = async (
  app: string,
  action: string,
  userId: string,
  params: Record<string, any>,
  runId?: string,
): Promise<IntegrationResult> => {
  if (!hasIntegrationAction(app, action)) {
    throw invalidConfig(app, `Action "${action}" is not supported for ${app}`);
  }
  try {
    return await HANDLERS[app][normalizeActionId(action)](userId, params || {}, runId);
  } catch (err: any) {
    if (err instanceof IntegrationError) throw err;
    // Unexpected programming error: surface without leaking params, and don't retry
    throw new IntegrationError(app, 'REQUEST_REJECTED', `${app} action failed unexpectedly`);
  }
};
