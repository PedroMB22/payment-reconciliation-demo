import { settlePayment } from './settle.js';
import type { OrderStore } from './store.js';
import type { MockPaymentProvider } from './provider.js';

export interface ReconcileSummary {
  scanned: number;
  recovered: number; // were undelivered, now delivered
  alreadyOk: number; // already delivered (no-op)
  skipped: number; // couldn't settle (mismatch / no order)
}

/**
 * The backstop. Runs on a schedule (e.g. every 10 min via cron). Pulls every
 * approved payment from the provider and pushes it through the SAME settlement
 * path the webhook uses. Because settlement is idempotent, already-delivered
 * orders no-op; only the ones whose webhook was lost actually get recovered.
 *
 * This is the line that turns "we lost a paid order" into "worst case, it's
 * delivered one cron cycle late." The webhook can fail however it likes; no
 * paid order stays undelivered.
 *
 * Note: this scans by provider status, not local state — so it recovers orders
 * even if our DB never heard about the payment at all.
 */
export async function reconcile(
  store: OrderStore,
  provider: MockPaymentProvider,
): Promise<ReconcileSummary> {
  const approved = provider.search('approved');

  let recovered = 0;
  let alreadyOk = 0;
  let skipped = 0;

  for (const payment of approved) {
    const result = await settlePayment(payment.id, store, provider);
    if (result.outcome === 'delivered') recovered++;
    else if (result.outcome === 'already_delivered') alreadyOk++;
    else skipped++;
  }

  return { scanned: approved.length, recovered, alreadyOk, skipped };
}
