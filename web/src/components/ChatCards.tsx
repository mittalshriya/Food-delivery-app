import { useEffect, useState } from 'react';
import { fullAddress, money, plural, time, warningText } from '../lib/format';
import { Link } from '../lib/router';
import type { Order, Preview } from '../lib/types';
import { useLiveOrder } from '../state/liveOrders';
import { useSession } from '../state/session';
import { ProgressBar } from './OrderProgress';
import { DietMark, Icon } from './ui';

export const YES = 'Yes, place the order';

function useExpired(iso: string) {
  const [expired, setExpired] = useState(() => new Date(iso).getTime() <= Date.now());
  useEffect(() => {
    const timer = window.setTimeout(() => setExpired(true), Math.max(0, new Date(iso).getTime() - Date.now()));
    return () => window.clearTimeout(timer);
  }, [iso]);
  return expired;
}

export function PreviewCard({ preview, active, busy, onSend, onChange }: {
  preview: Preview; active: boolean; busy: boolean; onSend: (text: string) => void; onChange: () => void;
}) {
  const expired = useExpired(preview.expires_at);
  const { city, budget } = useSession().me.profile;
  const second = preview.step === 2;
  // The server words this one for assistants. The second card already says it in full.
  const warnings = preview.warnings.filter((w) => w.code !== 'HIGH_VALUE');

  if (!active) {
    const count = preview.items.reduce((n, item) => n + item.quantity, 0);
    return (
      <p className="preview-old">
        Earlier check: {plural(count, 'item')} from {preview.restaurant.name}, {money(preview.total)}
      </p>
    );
  }
  return (
    <section className={`preview ${second ? 'preview-second' : ''}`} aria-label={second ? 'Second check' : 'Check your order'}>
      {second ? (
        <header>
          <h3>This order is {money(preview.total)}. Still want it?</h3>
          <p>Orders above {money(2000)} need a second yes. Nothing has been ordered yet.</p>
        </header>
      ) : (
        <header><h3>Check your order</h3><p>{preview.restaurant.name}</p></header>
      )}
      <ul className="lines">
        {preview.items.map((item) => (
          <li key={item.dish_id} className="line-simple">
            <span className="mono">{item.quantity} x</span>
            <span>{item.name} {item.veg_type && <DietMark type={item.veg_type} />}</span>
            <span className="mono">{money(item.line_total)}</span>
          </li>
        ))}
      </ul>
      <dl className="preview-facts">
        <div><dt>Deliver to</dt><dd>{fullAddress(preview.address, city)}</dd></div>
        <div><dt>Arrives in</dt><dd>About {preview.eta_minutes} min</dd></div>
        <div className="preview-total"><dt>Total</dt><dd className="mono">{money(preview.total)}</dd></div>
      </dl>
      {!second && preview.total > 2000 && (
        <p className="ticket-warning"><Icon name="alert" size={15} />Orders above {money(2000)} are checked twice, so Genie will ask once more.</p>
      )}
      {warnings.map((w, i) => (
        <p key={`${w.code}${i}`} className="ticket-warning"><Icon name="alert" size={15} />{warningText(w, preview.total, budget)}</p>
      ))}
      {expired ? (
        <div className="preview-actions">
          <p>This check has expired. Nothing was ordered.</p>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => onSend('Check my order')}>
            Check again
          </button>
        </div>
      ) : (
        <div className="preview-actions">
          <button type="button" className={`btn ${second ? 'btn-ink' : 'btn-primary'}`} disabled={busy} onClick={() => onSend(YES)}>
            {second ? `Yes, order for ${money(preview.total)}` : 'Place order'}
          </button>
          <button type="button" className="btn" onClick={onChange}>Change something</button>
          <p className="preview-expiry">Valid until {time(preview.expires_at)}</p>
        </div>
      )}
    </section>
  );
}

export function OrderCard({ order: initial }: { order: Order }) {
  const order = useLiveOrder(initial.id) ?? initial;
  return (
    <section className="order-card" aria-label={`Order from ${order.restaurant.name}`}>
      <header>
        <h3>{order.restaurant.name}</h3>
        <span className="mono">{money(order.total)}</span>
      </header>
      <ProgressBar order={order} />
      <Link to={`/orders/${order.id}`}>Order details</Link>
    </section>
  );
}
