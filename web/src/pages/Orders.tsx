import { useCallback, useState } from 'react';
import { OrderTicket } from '../components/Ticket';
import { ConfirmButton, LoadError, Loading, Notice } from '../components/ui';
import { api } from '../lib/api';
import { day, money, STATUS_LABEL, time } from '../lib/format';
import { messageOf, useLoad } from '../lib/hooks';
import { Link } from '../lib/router';
import type { Order } from '../lib/types';
import { putOrder, useLiveOrder } from '../state/liveOrders';

const loadOrders = () => api.orders();

function OrderRow({ order }: { order: Order }) {
  return (
    <li>
      <Link to={`/orders/${order.id}`} className="order-row">
        <span className="order-row-main">
          <strong>{order.restaurant.name}</strong>
          <span>{order.items.map((i) => `${i.quantity} x ${i.name}`).join(', ')}</span>
          <span className="order-row-date">{day(order.placed_at)}, {time(order.placed_at)}</span>
        </span>
        <span className="order-row-side">
          <span className="mono">{money(order.total)}</span>
          <span className={`status status-${order.status.toLowerCase()}`}>{STATUS_LABEL[order.status]}</span>
        </span>
      </Link>
    </li>
  );
}

export function Orders() {
  const { data, error, reload } = useLoad(loadOrders);
  return (
    <main className="page" id="main" tabIndex={-1}>
      <h1>Orders</h1>
      {error && <LoadError message={error} onRetry={reload} />}
      {!data && !error && <Loading>Loading your orders</Loading>}
      {data?.length === 0 && (
        <div className="empty">
          <p>You have not ordered anything yet.</p>
          <Link to="/" className="btn btn-primary">Ask Genie for something</Link>
        </div>
      )}
      {data && data.length > 0 && <ul className="order-list">{data.map((o) => <OrderRow key={o.id} order={o} />)}</ul>}
    </main>
  );
}

export function OrderDetail({ id }: { id: string }) {
  const load = useCallback(async () => {
    const order = await api.order(id);
    putOrder(order);
    return order;
  }, [id]);
  const { data, error, reload } = useLoad(load);
  const order = useLiveOrder(id) ?? data;
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const cancel = async () => {
    setCancelling(true);
    setCancelError(null);
    try {
      putOrder(await api.cancelOrder(id));
      document.getElementById('main')?.focus(); // The button that had focus is gone.
    } catch (cause) {
      setCancelError(messageOf(cause));
      load().catch(() => undefined); // The kitchen may have moved on. Show the current status.
    } finally {
      setCancelling(false);
    }
  };

  return (
    <main className="page page-narrow" id="main" tabIndex={-1}>
      <p className="back"><Link to="/orders">All orders</Link></p>
      {error && !order && <LoadError message={error} onRetry={reload} />}
      {!order && !error && <Loading>Loading this order</Loading>}
      {order && (
        <div className="hang">
          <div className="rail" aria-hidden="true" />
          <OrderTicket order={order} page>
            {cancelError && <Notice tone="error">{cancelError}</Notice>}
            {order.cancellable && (
              <ConfirmButton label="Cancel order" question="Cancel this order?" confirm="Yes, cancel it" keep="Keep order"
                busy={cancelling} onConfirm={() => void cancel()} />
            )}
            {(order.status === 'PREPARING' || order.status === 'OUT_FOR_DELIVERY') && (
              <p className="hint">The kitchen has started, so this order can no longer be cancelled.</p>
            )}
          </OrderTicket>
        </div>
      )}
    </main>
  );
}
