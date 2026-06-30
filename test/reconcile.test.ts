import { describe, it, expect, beforeEach } from 'vitest';
import { InMemoryOrderStore } from '../src/store.js';
import { MockPaymentProvider } from '../src/provider.js';
import { handleWebhook } from '../src/webhook.js';
import { reconcile } from '../src/reconcile.js';
import { sign } from '../src/signature.js';
import type { Payment } from '../src/types.js';

const SECRET = 'test-secret';

function setup() {
  const store = new InMemoryOrderStore();
  const provider: MockPaymentProvider = new MockPaymentProvider(SECRET, (headers, rawBody) =>
    handleWebhook(headers, rawBody, store, provider, SECRET).then((): void => undefined),
  );
  const order = (id: string, amount: number): Payment => {
    store.create({ id, amount, currency: 'USD', status: 'pending', paidByPaymentId: null, deliveredAt: null });
    return { id: `pay_${id}`, orderId: id, amount, currency: 'USD', status: 'pending', createdAt: new Date().toISOString() };
  };
  return { store, provider, order };
}

describe('webhook fast path', () => {
  it('delivers an order when the webhook fires', async () => {
    const { store, provider, order } = setup();
    await provider.pay(order('o1', 25));
    expect(store.get('o1')?.status).toBe('delivered');
  });

  it('rejects a forged webhook with a bad signature', async () => {
    const { store } = setup();
    const provider = new MockPaymentProvider(SECRET);
    store.create({ id: 'o1', amount: 25, currency: 'USD', status: 'pending', paidByPaymentId: null, deliveredAt: null });
    const rawBody = JSON.stringify({ type: 'payment.updated', data: { payment: { id: 'pay_o1', status: 'approved', amount: 25, currency: 'USD', metadata: { orderId: 'o1' } } } });
    const res = await handleWebhook({ 'x-timestamp': String(Math.floor(Date.now() / 1000)), 'x-signature': 'deadbeef' }, rawBody, store, provider, SECRET);
    expect(res.status).toBe(401);
    expect(store.get('o1')?.status).toBe('pending');
  });

  it('refuses to settle an order the provider never approved (even with a valid signature)', async () => {
    const { store } = setup();
    const provider = new MockPaymentProvider(SECRET); // provider has NO record of this payment
    store.create({ id: 'o1', amount: 25, currency: 'USD', status: 'pending', paidByPaymentId: null, deliveredAt: null });
    const rawBody = JSON.stringify({ type: 'payment.updated', data: { payment: { id: 'pay_o1', status: 'approved', amount: 25, currency: 'USD', metadata: { orderId: 'o1' } } } });
    const { ts, sig } = sign(rawBody, SECRET);
    const res = await handleWebhook({ 'x-timestamp': ts, 'x-signature': sig }, rawBody, store, provider, SECRET);
    expect(res.body.outcome).toBe('payment_not_approved');
    expect(store.get('o1')?.status).toBe('pending');
  });
});

describe('reconciliation backstop', () => {
  it('recovers an order whose webhook was lost', async () => {
    const { store, provider, order } = setup();
    provider.setOutage(true);
    await provider.pay(order('o1', 40)); // paid at provider, webhook dropped
    provider.setOutage(false);
    expect(store.get('o1')?.status).toBe('pending');

    const summary = await reconcile(store, provider);
    expect(summary.recovered).toBe(1);
    expect(store.get('o1')?.status).toBe('delivered');
  });

  it('is idempotent — running twice never double-delivers', async () => {
    const { store, provider, order } = setup();
    provider.setOutage(true);
    await provider.pay(order('o1', 40));
    provider.setOutage(false);

    const first = await reconcile(store, provider);
    const second = await reconcile(store, provider);
    expect(first.recovered).toBe(1);
    expect(second.recovered).toBe(0);
    expect(second.alreadyOk).toBe(1);
  });

  it('blocks settlement when the paid amount does not match the order', async () => {
    const { store, provider } = setup();
    store.create({ id: 'o1', amount: 100, currency: 'USD', status: 'pending', paidByPaymentId: null, deliveredAt: null });
    provider.setOutage(true);
    await provider.pay({ id: 'pay_o1', orderId: 'o1', amount: 5, currency: 'USD', status: 'pending', createdAt: new Date().toISOString() });
    provider.setOutage(false);

    const summary = await reconcile(store, provider);
    expect(summary.recovered).toBe(0);
    expect(summary.skipped).toBe(1);
    expect(store.get('o1')?.status).toBe('pending');
  });
});
