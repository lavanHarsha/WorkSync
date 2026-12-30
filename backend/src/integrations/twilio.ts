import { getCredentials, readApiKey } from './credentials';
import { invalidConfig, invalidProviderResponse } from './errors';
import { safeRequest } from './http';

export interface TwilioParams {
  to?: string;
  from?: string;
  message?: string;
  body?: string;
}

export async function sendTwilioSms(userId: string, params: TwilioParams) {
  const to = (params.to || '').trim();
  const body = (params.message || params.body || '').trim();
  if (!to || !body) throw invalidConfig('twilio', 'An SMS recipient and message are required');

  const credentials = await getCredentials(userId, 'twilio');
  const accountSid = credentials.accountSid;
  const authToken = readApiKey(credentials, ['authToken', 'apiKey', 'token']);
  if (typeof accountSid !== 'string' || !/^AC[0-9a-f]{32}$/i.test(accountSid) || !authToken) {
    throw invalidConfig('twilio', 'Reconnect Twilio with an Account SID and Auth Token');
  }
  const from = String(params.from || credentials.fromNumber || credentials.fromPhone || '').trim();
  if (!from) throw invalidConfig('twilio', 'Set a sender number in the workflow or Twilio connection');

  const response = await safeRequest('twilio', {
    url: 'https://api.twilio.com/2010-04-01/Accounts/' + accountSid + '/Messages.json',
    method: 'POST',
    data: new URLSearchParams({ To: to, From: from, Body: body }).toString(),
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: 'Basic ' + Buffer.from(accountSid + ':' + authToken).toString('base64'),
    },
  });
  const { sid, status } = response.data ?? {};
  if (typeof sid !== 'string' || typeof status !== 'string') throw invalidProviderResponse('twilio');
  return { message: 'Twilio accepted the SMS request', data: { sid, to, from, status } };
}
