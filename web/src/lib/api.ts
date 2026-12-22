import { createSseParser } from './sse';
import type {
  Cart, ChatEvent, Conversation, Me, Meta, NewToken, Order, Profile, TokenInfo, Usual,
} from './types';

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 0) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

let onSignedOut: () => void = () => undefined;
/** Called whenever a signed-in request comes back 401. */
export function setSignedOutHandler(handler: () => void) {
  onSignedOut = handler;
}

async function toError(res: Response): Promise<ApiError> {
  const fallback = res.status >= 500
    ? 'Twiggy had a problem on its side. Try again in a moment.'
    : 'That did not work. Try again.';
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string } };
    return new ApiError(body.error?.code ?? 'UNKNOWN', body.error?.message ?? fallback, res.status);
  } catch {
    return new ApiError('UNKNOWN', fallback, res.status);
  }
}

async function send(path: string, init: RequestInit, auth: boolean): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(path, { credentials: 'same-origin', ...init });
  } catch (cause) {
    if (init.signal?.aborted) throw cause;
    throw new ApiError('NETWORK', 'Genie cannot be reached. Check your connection and try again.');
  }
  if (res.ok) return res;
  if (res.status === 401 && auth) onSignedOut();
  throw await toError(res);
}

async function request<T>(method: string, path: string, body?: unknown, auth = true): Promise<T> {
  const res = await send(path, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  }, auth);
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

const id = encodeURIComponent;

export const api = {
  signup: (body: { email: string; password: string; name: string; profile: Profile }) =>
    request<Me>('POST', '/api/auth/signup', body, false),
  login: (email: string, password: string) =>
    request<unknown>('POST', '/api/auth/login', { email, password }, false),
  logout: () => request<unknown>('POST', '/api/auth/logout', undefined, false),
  /** The first call after load. A 401 here only means nobody is signed in. */
  me: () => request<Me>('GET', '/api/me', undefined, false),
  saveProfile: (profile: Profile) => request<Me>('PUT', '/api/profile', profile),
  meta: () => request<Meta>('GET', '/api/meta', undefined, false),

  cart: () => request<Cart>('GET', '/api/cart'),
  setQuantity: (dish_id: string, quantity: number) =>
    request<Cart>('POST', '/api/cart/items', { dish_id, quantity, mode: 'set' }),
  clearCart: () => request<unknown>('DELETE', '/api/cart'),

  orders: () => request<{ orders: Order[] }>('GET', '/api/orders').then((r) => r.orders),
  order: (orderId: string) => request<Order>('GET', `/api/orders/${id(orderId)}`),
  cancelOrder: (orderId: string) => request<Order>('POST', `/api/orders/${id(orderId)}/cancel`),

  usual: () => request<{ usual: Usual | null }>('GET', '/api/usual').then((r) => r.usual),

  tokens: () => request<{ tokens: TokenInfo[] }>('GET', '/api/tokens').then((r) => r.tokens),
  createToken: (name: string) => request<NewToken>('POST', '/api/tokens', { name }),
  revokeToken: (tokenId: string) => request<unknown>('DELETE', `/api/tokens/${id(tokenId)}`),

  conversation: () => request<Conversation>('GET', '/api/conversations/latest'),
};

const CUT_OFF = 'The reply was cut off before it finished. Try again.';

/** Sends one message and calls onEvent for each event. Resolves only after a proper end. */
export async function streamChat(
  body: { conversation_id?: string; message: string },
  onEvent: (event: ChatEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const res = await send('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(body),
    signal,
  }, true);
  if (!res.body) throw new ApiError('STREAM_CUT', CUT_OFF);

  let ended = false;
  let failure: ApiError | null = null;
  const parser = createSseParser((data) => {
    let event: ChatEvent;
    try {
      event = JSON.parse(data) as ChatEvent;
    } catch {
      return; // Not one of ours, for example a proxy keep-alive.
    }
    if (event.type === 'error') failure = new ApiError(event.code, event.message);
    if (event.type === 'done') ended = true;
    onEvent(event);
  });

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parser.push(decoder.decode(value, { stream: true }));
    }
  } catch (cause) {
    if (signal.aborted) throw cause;
    throw new ApiError('STREAM_CUT', CUT_OFF);
  }
  parser.push(decoder.decode());
  parser.end();
  if (failure) throw failure;
  if (!ended) throw new ApiError('STREAM_CUT', CUT_OFF);
}
