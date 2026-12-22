import { EventEmitter } from 'node:events';
import type { Order } from './services/orders.js';

export interface AppEvents {
  /** A user's cart changed (add, remove, replace, clear, or an order consumed it). The agent phase clears a pending preview on this. */
  on(event: 'cart', fn: (e: { userId: string }) => void): () => void;
  /** An order changed status, or was placed or cancelled. SSE streams listen to this. */
  on(event: 'order', fn: (e: { userId: string; order: Order }) => void): () => void;
  emit(event: 'cart', e: { userId: string }): void;
  emit(event: 'order', e: { userId: string; order: Order }): void;
}

export function createEvents(): AppEvents {
  const em = new EventEmitter();
  em.setMaxListeners(0);
  return {
    on(event: string, fn: (e: any) => void) {
      em.on(event, fn);
      return () => { em.off(event, fn); };
    },
    emit(event: string, e: unknown) {
      // A failing listener must never break a checkout.
      try { em.emit(event, e); } catch { /* ignore */ }
    },
  } as AppEvents;
}
