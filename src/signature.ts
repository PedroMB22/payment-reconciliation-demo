import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * HMAC-SHA256 over `${timestamp}.${rawBody}` — the standard webhook signing
 * scheme (Stripe, etc.). The timestamp is signed too, so an attacker can't
 * replay an old captured request.
 */
export function sign(rawBody: string, secret: string, nowMs: number = Date.now()): { ts: string; sig: string } {
  const ts = Math.floor(nowMs / 1000).toString();
  const sig = createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex');
  return { ts, sig };
}

/**
 * Constant-time verification + replay protection (reject signatures older than
 * `toleranceSec`). Returns false on any malformed input rather than throwing.
 */
export function verify(
  rawBody: string,
  ts: string,
  sig: string,
  secret: string,
  toleranceSec: number = 300,
  nowMs: number = Date.now(),
): boolean {
  const age = Math.abs(Math.floor(nowMs / 1000) - Number(ts));
  if (!Number.isFinite(age) || age > toleranceSec) return false;

  const expected = createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex');
  try {
    const a = Buffer.from(expected, 'hex');
    const b = Buffer.from(sig, 'hex');
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}
