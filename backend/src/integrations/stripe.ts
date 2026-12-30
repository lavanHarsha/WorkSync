import { getApiKey } from './credentials';
import { invalidConfig, invalidProviderResponse } from './errors';
import { safeRequest } from './http';

export interface StripeParams {
  email?: string;
  name?: string;
  description?: string;
  phone?: string;
}

export async function createStripeCustomer(userId: string, params: StripeParams, runId?: string) {
  const email = (params.email || '').trim();
  const name = (params.name || '').trim();
  if (!email && !name) throw invalidConfig('stripe', 'A customer name or email is required');

  const form = new URLSearchParams();
  if (email) form.set('email', email);
  if (name) form.set('name', name);
  if (params.description) form.set('description', params.description);
  if (params.phone) form.set('phone', params.phone);

  const response = await safeRequest('stripe', {
    url: 'https://api.stripe.com/v1/customers', method: 'POST', data: form.toString(),
    headers: {
      Authorization: 'Bearer ' + await getApiKey(userId, 'stripe', ['apiKey', 'secretKey']),
      'Content-Type': 'application/x-www-form-urlencoded',
      ...(runId ? { 'Idempotency-Key': 'worksync-' + runId } : {}),
    },
  });
  const { id, livemode } = response.data ?? {};
  if (typeof id !== 'string' || !id) throw invalidProviderResponse('stripe');
  return { message: 'Stripe customer created', data: { id, livemode } };
}
