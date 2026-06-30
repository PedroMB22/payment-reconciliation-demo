import { InMemoryOrderStore } from './store.js';
import { MockPaymentProvider } from './provider.js';
import { handleWebhook } from './webhook.js';
import { reconcile } from './reconcile.js';
import type { Payment } from './types.js';

/**
 * Runnable story (`npm run demo`):
 *
 *   1. Create 5 orders.
 *   2. 3 customers pay normally  → webhook fires → delivered.
 *   3. 2 customers pay during a WEBHOOK OUTAGE → paid at the provider, but the
 *      webhook is lost → NOT delivered.
 *   4. Reconciliation job runs → recovers exactly those 2.
 *   5. Reconciliation runs again → recovers 0 (idempotent, no double-delivery).
 */

const SECRET = 'demo-secret';
const store = new InMemoryOrderStore();

// The provider delivers webhooks straight into our handler (in-process).
const provider: MockPaymentProvider = new MockPaymentProvider(SECRET, (headers, rawBody) =>
  handleWebhook(headers, rawBody, store, provider, SECRET).then((): void => undefined),
);

function newOrder(i: number, amount: number): Payment {
  const orderId = `ord_${i}`;
  store.create({ id: orderId, amount, currency: 'USD', status: 'pending', paidByPaymentId: null, deliveredAt: null });
  return { id: `pay_${i}`, orderId, amount, currency: 'USD', status: 'pending', createdAt: new Date().toISOString() };
}

const deliveredCount = () => store.all().filter((o) => o.status === 'delivered').length;
const line = (s = '') => console.log(s);

async function main(): Promise<void> {
  line('\n=== Payment Reconciliation Demo ===');
  line('Webhook (fast path) + reconciliation (backstop). No paid order left behind.\n');

  const payments = [10, 20, 30, 40, 50].map((amt, i) => newOrder(i + 1, amt));
  line(`Created ${payments.length} orders (pending).`);

  for (let i = 0; i < 3; i++) await provider.pay(payments[i]!);
  line(`→ 3 normal payments        | delivered: ${deliveredCount()}/5  (webhooks worked ✅)`);

  line('\n💥 Webhook outage — provider stops delivering events...');
  provider.setOutage(true);
  for (let i = 3; i < 5; i++) await provider.pay(payments[i]!);
  provider.setOutage(false);
  line(`→ 2 paid during the outage | delivered: ${deliveredCount()}/5  (money taken, webhooks LOST ❌)`);

  line('\n🔄 Reconciliation job runs (this is the whole point)...');
  const first = await reconcile(store, provider);
  line(`   ${JSON.stringify(first)}`);
  line(`→ after reconcile          | delivered: ${deliveredCount()}/5  (recovered ✅)`);

  line('\n🔁 Reconciliation runs again (proving idempotency)...');
  const second = await reconcile(store, provider);
  line(`   ${JSON.stringify(second)}  → recovered 0, nothing double-delivered`);

  line('\nFinal state:');
  for (const o of store.all()) {
    line(`   ${o.id}  $${String(o.amount).padStart(3)}  ${o.status.padEnd(9)}  settled by ${o.paidByPaymentId ?? '—'}`);
  }
  line('');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
