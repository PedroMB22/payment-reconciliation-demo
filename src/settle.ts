import type { OrderStore } from './store.js';
import type { MockPaymentProvider } from './provider.js';

/** Orders may be off from the payment by sub-cent rounding; block anything larger. */
const AMOUNT_TOLERANCE = 0.5;

export type SettleOutcome =
  | 'delivered'
  | 'already_delivered'
  | 'amount_mismatch'
  | 'order_not_found'
  | 'payment_not_approved';

export interface SettleResult {
  ok: boolean;
  outcome: SettleOutcome;
}

/**
 * THE single settlement path. Both the webhook handler and the reconciliation
 * job call this — so there is exactly one place where an order gets delivered,
 * and it behaves identically no matter what triggered it.
 *
 * Two non-negotiable properties:
 *
 *  1. Trust the provider, not the caller. Amount and status are re-read from
 *     the provider API (`provider.get`). A webhook body is attacker-controllable;
 *     the API response is the source of truth. (Defense-in-depth: even a forged
 *     "you got paid" webhook can't settle an order the provider didn't approve.)
 *
 *  2. Idempotent. Delivering the same order from the same payment twice is a
 *     no-op. This is what makes it safe for the webhook AND the cron to both
 *     fire for the same payment — nobody gets double-delivered.
 */
export async function settlePayment(
  paymentId: string,
  store: OrderStore,
  provider: MockPaymentProvider,
): Promise<SettleResult> {
  const payment = provider.get(paymentId);
  if (!payment || payment.status !== 'approved') {
    return { ok: false, outcome: 'payment_not_approved' };
  }

  const order = store.get(payment.orderId);
  if (!order) return { ok: false, outcome: 'order_not_found' };

  // Idempotency: already delivered by this exact payment → no-op success.
  if (order.status === 'delivered' && order.paidByPaymentId === payment.id) {
    return { ok: true, outcome: 'already_delivered' };
  }

  // Anti-fraud: the amount paid must match the amount owed.
  if (Math.abs(order.amount - payment.amount) > AMOUNT_TOLERANCE) {
    return { ok: false, outcome: 'amount_mismatch' };
  }

  store.update(order.id, {
    status: 'delivered',
    paidByPaymentId: payment.id,
    deliveredAt: new Date().toISOString(),
  });
  return { ok: true, outcome: 'delivered' };
}
