// Domain types. Intentionally provider-agnostic — swap MockPaymentProvider for
// a real Stripe/PSP adapter and the rest of the system is unchanged.

export type PaymentStatus = 'pending' | 'approved' | 'rejected';

export interface Payment {
  id: string;
  orderId: string;
  amount: number; // major units, e.g. USD
  currency: string;
  status: PaymentStatus;
  createdAt: string;
}

export type OrderStatus = 'pending' | 'delivered';

export interface Order {
  id: string;
  amount: number;
  currency: string;
  status: OrderStatus;
  /** Idempotency anchor: which payment settled this order (null until delivered). */
  paidByPaymentId: string | null;
  deliveredAt: string | null;
}

/** Shape the provider posts to our webhook and stores in its API. */
export interface WebhookEvent {
  type: 'payment.updated';
  data: {
    payment: {
      id: string;
      status: PaymentStatus;
      amount: number;
      currency: string;
      metadata: { orderId: string };
    };
  };
}
