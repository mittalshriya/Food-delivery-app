import { useCallback, useSyncExternalStore } from 'react';
import { api } from '../lib/api';
import { isFinal } from '../lib/format';
import type { Order } from '../lib/types';

/**
 * One shared copy of each order and one event stream per order, however many
 * parts of the page show it. Browsers allow few connections per site.
 */
const orders = new Map<string, Order>();
const listeners = new Map<string, Set<() => void>>();
const streams = new Map<string, EventSource>();
const retries = new Map<string, number>();
const RETRY_MS = 4000;

export function putOrder(order: Order) {
  const known = orders.get(order.id);
  // A slow response must not move an order backwards.
  if (known && known.history.length > order.history.length) return;
  orders.set(order.id, order);
  if (isFinal(order.status)) close(order.id);
  listeners.get(order.id)?.forEach((notify) => notify());
}

export function forgetOrders() {
  [...streams.keys(), ...retries.keys()].forEach(close);
  orders.clear();
}

function close(id: string) {
  streams.get(id)?.close();
  streams.delete(id);
  window.clearTimeout(retries.get(id));
  retries.delete(id);
}

function retryLater(id: string) {
  close(id);
  retries.set(id, window.setTimeout(() => {
    retries.delete(id);
    // A plain read first: it catches up missed changes and notices an expired session.
    api.order(id).then((order) => {
      putOrder(order);
      open(id);
    }, (error: { status?: number }) => {
      if (listeners.has(id) && error.status !== 401 && error.status !== 404) retryLater(id);
    });
  }, RETRY_MS));
}

function open(id: string) {
  const known = orders.get(id);
  if (!listeners.has(id) || streams.has(id) || retries.has(id) || (known && isFinal(known.status))) return;
  const stream = new EventSource(`/api/orders/${encodeURIComponent(id)}/stream`);
  streams.set(id, stream);
  stream.addEventListener('order', (e: MessageEvent<string>) => putOrder(JSON.parse(e.data) as Order));
  stream.onerror = () => {
    if (stream.readyState === EventSource.CLOSED) retryLater(id);
  };
}

/** The latest known version of an order, kept current while the component is mounted. */
export function useLiveOrder(id: string | null): Order | null {
  const subscribe = useCallback((notify: () => void) => {
    if (!id) return () => undefined;
    const set = listeners.get(id) ?? new Set();
    listeners.set(id, set.add(notify));
    open(id);
    return () => {
      set.delete(notify);
      if (set.size === 0) {
        listeners.delete(id);
        close(id);
      }
    };
  }, [id]);
  return useSyncExternalStore(subscribe, () => (id ? orders.get(id) ?? null : null));
}
