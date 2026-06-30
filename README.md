# Payment Reconciliation — never lose a paid order

A small, self-contained system that guarantees **every paid order gets delivered — even when webhooks fail.**

Webhooks are the happy path for payment notifications, but they *will* fail: the provider has an outage, your endpoint flaps during a deploy, a network blip drops the event. When that happens, the customer was charged but your system never finds out — money in, nothing delivered. This project fixes that with a **reconciliation backstop** and **end-to-end idempotency**.

> Extracted and generalized from a production system I built that processes real payments. The provider here is mocked so you can run the whole thing in 10 seconds with no accounts or keys.

---

## The idea

```
                 ┌─────────────┐
   payment ──────▶  PROVIDER   │
                 └──────┬──────┘
            webhook     │      search API
          (fast path)   │   (source of truth)
                        ▼              ▼
                 ┌──────────────────────────┐
                 │   settlePayment()         │  ◀── ONE settlement path,
                 │   • re-read provider      │      idempotent, called by
                 │   • verify amount         │      BOTH the webhook and
                 │   • deliver once          │      the cron
                 └──────────────────────────┘
                        ▲
            reconcile() │  (cron, every ~10 min)
          polls approved payments, settles any
          order not yet delivered → recovers
          whatever the webhook lost
```

Two paths, **one** settlement function:

- **Webhook** = fast path. Delivers in seconds when it works.
- **`reconcile()`** = backstop. Polls the provider for approved payments and settles anything still undelivered. Worst case, a lost webhook costs you *one cron cycle* of latency — never a lost order.

Because `settlePayment()` is **idempotent**, both can safely fire for the same payment: the second one is a no-op. Nobody gets double-delivered.

---

## Run it

```bash
npm install
npm run demo     # the story below, end to end
npm test         # idempotency, recovery, fraud + forgery rejection
```

`npm run demo` output:

```
Created 5 orders (pending).
→ 3 normal payments        | delivered: 3/5  (webhooks worked ✅)

💥 Webhook outage — provider stops delivering events...
→ 2 paid during the outage | delivered: 3/5  (money taken, webhooks LOST ❌)

🔄 Reconciliation job runs (this is the whole point)...
   {"scanned":5,"recovered":2,"alreadyOk":3,"skipped":0}
→ after reconcile          | delivered: 5/5  (recovered ✅)

🔁 Reconciliation runs again (proving idempotency)...
   {"scanned":5,"recovered":0,"alreadyOk":5,"skipped":0}  → recovered 0, nothing double-delivered
```

### As a service

```bash
npm start
curl -X POST localhost:3000/payments -H 'content-type: application/json' -d '{"amount":40}'
curl -X POST 'localhost:3000/payments?outage=1' -H 'content-type: application/json' -d '{"amount":50}'  # webhook dropped
curl -X POST localhost:3000/reconcile     # recovers the dropped one
curl localhost:3000/orders
```

---

## Design decisions worth calling out

- **One settlement path.** The webhook and the cron both call `settlePayment()`. There is exactly one place an order can be delivered, so the two paths can't diverge.
- **Trust the provider, not the caller.** Amount and status are re-read from the provider API inside `settlePayment()`. A webhook body is attacker-controllable; a forged "you got paid" event can't settle an order the provider never approved. (See the test.)
- **Idempotency is the keystone.** Keyed on `(order, payment)`. It's what makes "fire both paths" safe and what makes the cron re-runnable.
- **Signed webhooks with replay protection.** HMAC-SHA256 over `${timestamp}.${body}`, constant-time compare, reject stale timestamps.
- **Amount validation.** Pay $5 for a $100 order → blocked, not delivered.
- **Provider-agnostic.** Swap `MockPaymentProvider` for a Stripe/PSP adapter and an in-memory store for Postgres — nothing else changes. The interfaces are the contract.

---

## Layout

```
src/
  signature.ts   HMAC sign/verify (+ replay protection)
  store.ts       OrderStore interface + in-memory impl (swap for Postgres)
  provider.ts    mock PSP: fires signed webhooks, exposes a search API, can simulate outages
  settle.ts      the one idempotent settlement path
  webhook.ts     fast path: verify signature → settle
  reconcile.ts   backstop: poll approved payments → settle the undelivered
  server.ts      tiny HTTP surface (deployable)
  demo.ts        the runnable story
test/
  reconcile.test.ts
```

## Tech

TypeScript · Node · Express · Vitest · HMAC · idempotency · zero runtime config.

MIT.
