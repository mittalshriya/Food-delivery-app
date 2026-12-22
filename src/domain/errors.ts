export type ErrorCode =
  | 'DIET_CONFLICT' | 'ALLERGEN_CONFLICT' | 'RESTAURANT_CLOSED' | 'OUT_OF_DELIVERY_AREA'
  | 'DIFFERENT_RESTAURANT' | 'EMPTY_CART' | 'OVER_LIMIT' | 'CONFIRMATION_INVALID'
  | 'CONFIRMATION_EXPIRED' | 'CONFIRMATION_USED' | 'CART_CHANGED' | 'NOT_CANCELLABLE'
  | 'NOT_FOUND' | 'VALIDATION'
  // HTTP-only additions
  | 'UNAUTHENTICATED' | 'INVALID_CREDENTIALS' | 'EMAIL_TAKEN' | 'RATE_LIMITED' | 'FORBIDDEN_ORIGIN' | 'INTERNAL' | 'AGENT_NOT_CONFIGURED' | 'CONVERSATION_BUSY';

const STATUS: Record<ErrorCode, number> = {
  DIET_CONFLICT: 409, ALLERGEN_CONFLICT: 409, RESTAURANT_CLOSED: 409, OUT_OF_DELIVERY_AREA: 409,
  DIFFERENT_RESTAURANT: 409, EMPTY_CART: 409, OVER_LIMIT: 409, CONFIRMATION_INVALID: 409,
  CONFIRMATION_EXPIRED: 410, CONFIRMATION_USED: 409, CART_CHANGED: 409, NOT_CANCELLABLE: 409,
  NOT_FOUND: 404, VALIDATION: 400, UNAUTHENTICATED: 401, INVALID_CREDENTIALS: 401, EMAIL_TAKEN: 409,
  RATE_LIMITED: 429, FORBIDDEN_ORIGIN: 403, INTERNAL: 500, AGENT_NOT_CONFIGURED: 503, CONVERSATION_BUSY: 409,
};

export class AppError extends Error {
  readonly status: number;
  constructor(public readonly code: ErrorCode, message: string, public readonly details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.status = STATUS[code];
  }
  toBody() {
    return { error: { code: this.code, message: this.message, ...(this.details !== undefined ? { details: this.details } : {}) } };
  }
}

export const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found.`);
export const validation = (message: string, details?: unknown) => new AppError('VALIDATION', message, details);
