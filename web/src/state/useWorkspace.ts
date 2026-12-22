import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { api, ApiError, streamChat } from '../lib/api';
import { isFinal } from '../lib/format';
import { messageOf } from '../lib/hooks';
import type { Cart, ChatEvent } from '../lib/types';
import { chatReducer, initialChat, sameCart } from './chatReducer';
import { putOrder } from './liveOrders';

let counter = 0;

/** Chat, cart and the order being tracked. Lives above the pages so a reply survives navigation. */
export function useWorkspace() {
  const [chat, dispatch] = useReducer(chatReducer, initialChat);
  const [cart, setCartState] = useState<Cart | null>(null);
  const [cartError, setCartError] = useState<string | null>(null);
  const [busyDish, setBusyDish] = useState<string | null>(null);
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const cartRef = useRef<Cart | null>(null);
  const conversationId = useRef<string | null>(null);

  /** Returns whether the contents changed, because a changed cart cancels a pending check. */
  const setCart = useCallback((next: Cart) => {
    const changed = !sameCart(cartRef.current, next);
    cartRef.current = next;
    setCartState(next);
    setCartError(null);
    return changed;
  }, []);

  const refreshCart = useCallback(async () => {
    try {
      if (setCart(await api.cart())) dispatch({ type: 'cart_changed' });
    } catch (error) {
      setCartError(messageOf(error));
    }
  }, [setCart]);

  const loadHistory = useCallback(async () => {
    // The cart first: loading it must not cancel the restored preview.
    const [conversation] = await Promise.allSettled([
      api.conversation(),
      api.cart().then(setCart, (error: unknown) => setCartError(messageOf(error))),
    ]);
    if (conversation.status === 'rejected') {
      dispatch({ type: 'history_failed' });
      return;
    }
    conversationId.current = conversation.value.conversation_id;
    dispatch({ type: 'history', conversation: conversation.value });
  }, [setCart]);

  useEffect(() => {
    void loadHistory();
    api.orders().then((orders) => {
      const active = orders.find((o) => !isFinal(o.status));
      if (!active) return;
      putOrder(active);
      setActiveOrderId((id) => id ?? active.id);
    }, () => undefined); // The Orders page reports its own errors.
    return () => controller.current?.abort();
  }, [loadHistory]);

  const onEvent = useCallback((event: ChatEvent) => {
    if (event.type === 'start') conversationId.current = event.conversation_id;
    if (event.type === 'order') {
      putOrder(event.order);
      setActiveOrderId(event.order.id);
    }
    dispatch({ type: 'event', event, cartChanged: event.type === 'cart' && setCart(event.cart) });
  }, [setCart]);

  const run = useCallback(async (text: string, retry: boolean) => {
    if (controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    setStreaming(true);
    counter += 1;
    dispatch({ type: 'send', id: `m${counter}`, text, retry });
    try {
      await streamChat({
        message: text,
        ...(conversationId.current ? { conversation_id: conversationId.current } : {}),
      }, (event) => { if (!abort.signal.aborted) onEvent(event); }, abort.signal);
    } catch (error) {
      if (controller.current !== abort) return; // A new chat replaced this one.
      if (abort.signal.aborted) dispatch({ type: 'stopped' });
      else {
        dispatch({
          type: 'failed',
          error: error instanceof ApiError ? error : new ApiError('UNKNOWN', messageOf(error)),
        });
      }
      // The server may have changed the cart before the reply ended.
      if (!(error instanceof ApiError && error.status === 401)) void refreshCart();
    } finally {
      if (controller.current === abort) {
        controller.current = null;
        setStreaming(false);
      }
    }
  }, [onEvent, refreshCart]);

  const send = useCallback((text: string) => { void run(text, false); }, [run]);
  const retry = useCallback((text: string) => { void run(text, true); }, [run]);
  const stop = useCallback(() => controller.current?.abort(), []);

  const newChat = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    conversationId.current = null;
    setStreaming(false);
    dispatch({ type: 'reset' });
  }, []);

  const reloadHistory = useCallback(() => {
    dispatch({ type: 'history_loading' });
    void loadHistory();
  }, [loadHistory]);

  const setQuantity = useCallback(async (dishId: string, quantity: number) => {
    setBusyDish(dishId);
    try {
      setCart(await api.setQuantity(dishId, quantity));
      dispatch({ type: 'cart_changed' });
    } catch (error) {
      setCartError(messageOf(error));
    } finally {
      setBusyDish(null);
    }
  }, [setCart]);

  const clearCart = useCallback(async () => {
    try {
      await api.clearCart();
      await refreshCart();
    } catch (error) {
      setCartError(messageOf(error));
    }
  }, [refreshCart]);

  /** A saved profile can change the ticket's warnings and always cancels a pending check. */
  const profileChanged = useCallback(() => {
    dispatch({ type: 'cart_changed' });
    return refreshCart();
  }, [refreshCart]);

  return {
    chat, cart, cartError, busyDish, activeOrderId, streaming,
    send, retry, stop, newChat, reloadHistory, setQuantity, clearCart, refreshCart, profileChanged,
  };
}
export type Workspace = ReturnType<typeof useWorkspace>;
