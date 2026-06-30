import express from 'express';
import { InMemoryOrderStore } from './store.js';
import { MockPaymentProvider } from './provider.js';
import { handleWebhook } from './webhook.js';
import { reconcile } from './reconcile.js';
import type { Payment } from './types.js';

/**
 * Minimal HTTP surface so the demo is deployable (Render/Railway/Fly/etc.):
 *
 *   POST /payments      create + pay an order  { orderId, amount }  (?outage=1 drops the webhook)
 *   POST /webhook       provider → us (signed)
 *   POST /reconcile     run the backstop now
 *   GET  /orders        inspect state
 *   GET  /healthz       liveness
 */

const SECRET = process.env.WEBHOOK_SECRET || 'demo-secret';
const store = new InMemoryOrderStore();
const provider: MockPaymentProvider = new MockPaymentProvider(SECRET, (headers, rawBody) =>
  handleWebhook(headers, rawBody, store, provider, SECRET).then((): void => undefined),
);

const app = express();
app.use(express.json());

let seq = 0;

app.get('/healthz', (_req, res) => res.json({ ok: true }));

app.post('/payments', async (req, res) => {
  const amount = Number(req.body?.amount ?? 10);
  const orderId = String(req.body?.orderId ?? `ord_${++seq}`);
  if (!store.get(orderId)) {
    store.create({ id: orderId, amount, currency: 'USD', status: 'pending', paidByPaymentId: null, deliveredAt: null });
  }
  const payment: Payment = { id: `pay_${++seq}`, orderId, amount, currency: 'USD', status: 'pending', createdAt: new Date().toISOString() };

  const outage = req.query.outage === '1';
  provider.setOutage(outage);
  await provider.pay(payment);
  provider.setOutage(false);

  res.json({ orderId, paymentId: payment.id, webhookDropped: outage, order: store.get(orderId) });
});

app.post('/reconcile', async (_req, res) => res.json(await reconcile(store, provider)));
app.get('/orders', (_req, res) => res.json(store.all()));

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`payment-reconciliation-demo listening on :${port}`));
