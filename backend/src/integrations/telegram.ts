import { getCredentials, readApiKey } from './credentials';
import { invalidConfig, invalidProviderResponse } from './errors';
import { safeRequest } from './http';

export interface TelegramParams {
  chatId?: string | number;
  message?: string;
  text?: string;
  parseMode?: 'Markdown' | 'HTML' | 'MarkdownV2';
}

export async function sendTelegramMessage(userId: string, params: TelegramParams) {
  const text = (params.message || params.text || '').trim();
  if (!text) throw invalidConfig('telegram', 'Telegram message content is required');
  const credentials = await getCredentials(userId, 'telegram');
  const token = readApiKey(credentials, ['botToken', 'token', 'apiKey'])?.replace(/^bot/, '');
  if (!token || !/^\d+:[A-Za-z0-9_-]+$/.test(token)) {
    throw invalidConfig('telegram', 'A valid Telegram Bot token is required');
  }
  const chatId = String(params.chatId ?? credentials.chatId ?? '').trim();
  if (!chatId) throw invalidConfig('telegram', 'Telegram chat ID is required');
  const response = await safeRequest('telegram', {
    url: 'https://api.telegram.org/bot' + token + '/sendMessage',
    method: 'POST',
    data: { chat_id: chatId, text, ...(params.parseMode ? { parse_mode: params.parseMode } : {}) },
  });
  const messageId = response.data?.result?.message_id;
  if (response.data?.ok !== true || !Number.isSafeInteger(messageId)) throw invalidProviderResponse('telegram');
  return { message: 'Telegram message sent', data: { chatId, messageId } };
}
