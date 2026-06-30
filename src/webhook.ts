import { verify } from './signature.js';
import { settlePayment } from './settle.js';
import type { OrderStore } from './store.js';
import type { MockPaymentProvider } from './provider.js';
import type { WebhookEvent } from './types.js';

export interface WebhookResponse {
  status: number;
  body: Record<string, unknown>;
}

/**
 * The fast path: provider → webhook → settle. Verifies the signature, then
 * hands the payment id to the shared settlement path (which re-reads the
 * provider, so a valid signature alone can't settle an unpaid order).
 */
export async function handleWebhook(
  headers: Record<string, string>,
  rawBody: string,
  store: OrderStore,
  provider: MockPaymentProvider,
  secret: string,
): Promise<WebhookResponse> {
  const ts = headers['x-timestamp'];
  const sig = headers['x-signature'];
  if (!ts || !sig || !verify(rawBody, ts, sig, secret)) {
    return { status: 401, body: { error: 'invalid signature' } };
  }

  let evt: WebhookEvent;
  try {
    evt = JSON.parse(rawBody) as WebhookEvent;
  } catch {
    return { status: 400, body: { error: 'invalid json' } };
  }

  const paymentId = evt?.data?.payment?.id;
  if (!paymentId) {
    return { status: 200, body: { received: true, skipped: 'no payment id' } };
  }

  const result = await settlePayment(paymentId, store, provider);
  // Always 200 so the provider doesn't retry-storm us; the outcome is logged.
  return { status: 200, body: { received: true, outcome: result.outcome } };
}
