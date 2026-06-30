import type { Order } from './types.js';

/**
 * Repository interface — the rest of the system depends on this, not on a
 * concrete DB. The in-memory impl below keeps the demo zero-setup; swapping in
 * Postgres/Prisma is a drop-in (implement the same 5 methods).
 */
export interface OrderStore {
  create(order: Order): void;
  get(id: string): Order | undefined;
  update(id: string, patch: Partial<Order>): void;
  /** Orders that are paid-for but not yet delivered are found via the provider; here we expose all + a helper. */
  all(): Order[];
  undelivered(): Order[];
}

export class InMemoryOrderStore implements OrderStore {
  private readonly orders = new Map<string, Order>();

  create(order: Order): void {
    this.orders.set(order.id, { ...order });
  }

  get(id: string): Order | undefined {
    const o = this.orders.get(id);
    return o ? { ...o } : undefined;
  }

  update(id: string, patch: Partial<Order>): void {
    const current = this.orders.get(id);
    if (!current) throw new Error(`order ${id} not found`);
    this.orders.set(id, { ...current, ...patch });
  }

  all(): Order[] {
    return [...this.orders.values()].map((o) => ({ ...o }));
  }

  undelivered(): Order[] {
    return this.all().filter((o) => o.status !== 'delivered');
  }
}
