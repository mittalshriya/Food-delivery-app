import { useRef, type ReactNode } from 'react';
import { allergen, cartSummary, fullAddress, money, STATUS_LABEL, time, warningText } from '../lib/format';
import { Link } from '../lib/router';
import type { Cart, Order } from '../lib/types';
import { useLiveOrder } from '../state/liveOrders';
import { useSession } from '../state/session';
import type { Workspace } from '../state/useWorkspace';
import { StatusSteps } from './OrderProgress';
import { DietMark, Icon, LoadError, Loading, Spice } from './ui';

/** The printed slip. `ticket` draws the outline, `paper` cuts the perforated edge. */
export function Paper({ children }: { children: ReactNode }) {
  return <div className="ticket"><div className="paper">{children}</div></div>;
}

function Stamp({ order }: { order: Order }) {
  const cancelled = order.status === 'CANCELLED';
  const last = cancelled || order.status === 'DELIVERED';
  return (
    <div className={`stamp ${cancelled ? 'stamp-cancelled' : ''}`}>
      <strong>{last ? STATUS_LABEL[order.status] : 'Order placed'}</strong>
      <span className="mono">{time((last ? order.history.at(-1)?.at : undefined) ?? order.placed_at)}</span>
    </div>
  );
}

export function OrderTicket({ order, page = false, children }: { order: Order; page?: boolean; children?: ReactNode }) {
  const Heading = page ? 'h1' : 'h2';
  return (
    <Paper>
      <header className="ticket-head">
        <Heading>{order.restaurant.name}</Heading>
        <p className="mono ticket-id">{order.id}</p>
      </header>
      <ul className="lines">
        {order.items.map((item) => (
          <li key={item.dish_id} className="line-simple">
            <span className="mono">{item.quantity} x</span>
            <span>{item.name}</span>
            <span className="mono">{money(item.line_total)}</span>
          </li>
        ))}
      </ul>
      <div className="ticket-total"><span>Total</span><span className="mono">{money(order.total)}</span></div>
      <Stamp key={order.status === 'CANCELLED' ? 'cancelled' : 'placed'} order={order} />
      <div className="tear" aria-hidden="true" />
      {page && <p className="sr-only" role="status">Order status: {STATUS_LABEL[order.status]}</p>}
      <StatusSteps order={order} />
      <p className="ticket-address">To {order.address}</p>
      {children}
    </Paper>
  );
}

function CartTicket({ cart, workspace, onAsk, keepFocus }: {
  cart: Cart; workspace: Workspace; onAsk: () => void; keepFocus: () => void;
}) {
  const { me } = useSession();
  const { busyDish, chat, streaming, cartError } = workspace;
  const avoid = [...new Set([...me.profile.allergens, ...cart.avoid_allergens])];
  const summary = cartSummary(cart);

  const change = (dishId: string, quantity: number) => {
    if (busyDish) return;
    if (quantity === 0) keepFocus();
    void workspace.setQuantity(dishId, quantity);
  };

  return (
    <Paper>
      <header className="ticket-head">
        <h2>{cart.restaurant?.name ?? 'Your ticket'}</h2>
        <p>{cart.restaurant?.cuisine}{cart.eta_minutes !== null && `, about ${cart.eta_minutes} min`}</p>
      </header>
      {avoid.length > 0 && (
        <ul className="kitchen-note" aria-label="Kept off this order">
          {avoid.map((a) => <li key={a}>No {allergen(a)}</li>)}
        </ul>
      )}
      <ul className="lines">
        {cart.items.map((item) => (
          <li key={item.dish_id} className="line" aria-busy={busyDish === item.dish_id}>
            <span className="line-name">{item.name}</span>
            <span className="mono line-price">{money(item.line_total)}</span>
            <span className="line-meta">
              <DietMark type={item.veg_type} />
              <Spice level={item.spice_level} />
            </span>
            <span className="line-edit">
              <span className="stepper" role="group" aria-label={`Quantity of ${item.name}`}>
                <button type="button" aria-label="One less" aria-disabled={item.quantity <= 1}
                  onClick={() => { if (item.quantity > 1) change(item.dish_id, item.quantity - 1); }}>
                  <Icon name="minus" size={15} />
                </button>
                <span className="mono" aria-live="polite">{item.quantity}</span>
                <button type="button" aria-label="One more" onClick={() => change(item.dish_id, item.quantity + 1)}>
                  <Icon name="plus" size={15} />
                </button>
              </span>
              <button type="button" className="text-button" onClick={() => change(item.dish_id, 0)}>
                Remove<span className="sr-only"> {item.name}</span>
              </button>
            </span>
          </li>
        ))}
      </ul>
      <div className="ticket-total">
        <span>Total for {summary.count}</span>
        <span className="mono">{summary.total}</span>
      </div>
      {cart.warnings.map((w, i) => (
        <p key={`${w.code}${i}`} className="ticket-warning"><Icon name="alert" size={15} />{warningText(w, cart.total, me.profile.budget)}</p>
      ))}
      {cartError && <p className="ticket-warning is-error" role="alert"><Icon name="alert" size={15} />{cartError}</p>}
      <div className="tear" aria-hidden="true" />
      <p className="ticket-address">To {fullAddress(me.profile.address, me.profile.city)}</p>
      {chat.pending
        ? <p className="ticket-waiting">Genie is waiting for your yes in the chat.</p>
        : (
          <button type="button" className="btn btn-primary btn-wide" disabled={streaming}
            onClick={() => { onAsk(); workspace.send('Check my order'); }}>
            Check order
          </button>
        )}
      <button type="button" className="text-button ticket-clear" onClick={() => { keepFocus(); void workspace.clearCart(); }}>
        Clear ticket
      </button>
    </Paper>
  );
}

/** The live ticket. Its wrapper takes focus when the button that had it is removed. */
export function Ticket(props: { workspace: Workspace; onAsk: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  return (
    <div ref={root} className="ticket-root" role="group" aria-label="Your ticket" tabIndex={-1}>
      <TicketContent {...props} keepFocus={() => root.current?.focus()} />
    </div>
  );
}

/** The cart, or the order being tracked, or a blank slip. */
function TicketContent({ workspace, onAsk, keepFocus }: {
  workspace: Workspace; onAsk: () => void; keepFocus: () => void;
}) {
  const { cart, cartError, activeOrderId } = workspace;
  const order = useLiveOrder(activeOrderId);
  if (cart && cart.items.length > 0) return <CartTicket cart={cart} workspace={workspace} onAsk={onAsk} keepFocus={keepFocus} />;
  if (order) {
    return (
      <OrderTicket order={order}>
        <Link to={`/orders/${order.id}`} className="btn btn-wide">Order details</Link>
      </OrderTicket>
    );
  }
  return (
    <Paper>
      <header className="ticket-head"><h2>Your ticket</h2></header>
      {cart && (
        <>
          <div className="blank-lines" aria-hidden="true"><i /><i /><i /></div>
          <p className="ticket-empty">Nothing here yet. Dishes appear as Genie adds them.</p>
        </>
      )}
      {!cart && (cartError
        ? <LoadError message={cartError} onRetry={() => void workspace.refreshCart()} />
        : <Loading>Loading your ticket</Loading>)}
    </Paper>
  );
}
