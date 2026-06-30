import type { Payment, PaymentStatus, WebhookEvent } from './types.js';
import { sign } from './signature.js';

/** Receives a signed webhook delivery (headers + raw body). */
export type WebhookSink = (headers: Record<string, string>, rawBody: string) => Promise<void> | void;

/**
 * Stand-in for a real payment provider (Stripe / Rebill / etc.). It does two
 * things a real PSP does and that our system relies on:
 *
 *   1. Fires a SIGNED webhook when a payment is approved — the fast path.
 *   2. Exposes a `search()` API to list payments by status — the source of
 *      truth the reconciliation job uses as a backstop.
 *
 * `setOutage(true)` simulates the real-world failure mode this whole project
 * exists for: the payment succeeds at the provider, but the webhook never
 * arrives (provider outage, our endpoint flaps, a deploy drops it, etc.).
 */
export class MockPaymentProvider {
  private readonly payments = new Map<string, Payment>();
  private dropWebhooks = false;

  constructor(
    private readonly secret: string,
    private readonly webhookSink: WebhookSink | null = null,
  ) {}

  setOutage(on: boolean): void {
    this.dropWebhooks = on;
  }

  /** A customer pays: the payment is approved and (unless outage) a webhook fires. */
  async pay(payment: Payment): Promise<void> {
    const approved: Payment = { ...payment, status: 'approved' };
    this.payments.set(approved.id, approved);

    if (this.dropWebhooks || !this.webhookSink) return; // outage → webhook lost
    const rawBody = JSON.stringify(this.toEvent(approved));
    const { ts, sig } = sign(rawBody, this.secret);
    await this.webhookSink({ 'x-timestamp': ts, 'x-signature': sig }, rawBody);
  }

  /** The list/search API the reconciler polls. Real PSPs paginate; same idea. */
  search(status: PaymentStatus): Payment[] {
    return [...this.payments.values()].filter((p) => p.status === status);
  }

  /** Single-payment lookup. The settlement path re-reads here — never trusts the webhook body. */
  get(id: string): Payment | undefined {
    return this.payments.get(id);
  }

  private toEvent(p: Payment): WebhookEvent {
    return {
      type: 'payment.updated',
      data: {
        payment: {
          id: p.id,
          status: p.status,
          amount: p.amount,
          currency: p.currency,
          metadata: { orderId: p.orderId },
        },
      },
    };
  }
}
