import { isFinal, STATUS_LABEL, STATUS_STEPS, time } from '../lib/format';
import type { Order } from '../lib/types';
import { Icon } from './ui';

const arrival = (order: Order) =>
  time(new Date(new Date(order.placed_at).getTime() + order.eta_minutes * 60_000).toISOString());

/** Compact bar for the chat card. */
export function ProgressBar({ order }: { order: Order }) {
  const at = STATUS_STEPS.indexOf(order.status);
  return (
    <div className="progress">
      <p className={`progress-label ${order.status === 'CANCELLED' ? 'is-cancelled' : ''}`} role="status">
        <strong>{STATUS_LABEL[order.status]}</strong>
        {!isFinal(order.status) && <span>Arrives about {arrival(order)}</span>}
      </p>
      {order.status !== 'CANCELLED' && (
        <div className="progress-bar" aria-hidden="true">
          {STATUS_STEPS.map((s, i) => <i key={s} className={i <= at ? 'on' : undefined} />)}
        </div>
      )}
    </div>
  );
}

/** Full list of steps with times. */
export function StatusSteps({ order }: { order: Order }) {
  const reached = new Map(order.history.map((h) => [h.status, h.at]));
  const steps = order.status === 'CANCELLED' ? order.history.map((h) => h.status) : STATUS_STEPS;
  return (
    <ol className="steps">
      {steps.map((status) => {
        const at = reached.get(status);
        const current = status === order.status;
        const classes = [at && 'is-done', current && 'is-current', status === 'CANCELLED' && 'is-cancelled'];
        return (
          <li key={status} aria-current={current ? 'step' : undefined} className={classes.filter(Boolean).join(' ')}>
            <span className="step-dot" aria-hidden="true">
              {at && <Icon name={status === 'CANCELLED' ? 'close' : 'check'} size={12} />}
            </span>
            <span>{STATUS_LABEL[status]}{!at && <span className="sr-only">, not yet</span>}</span>
            {at && <time dateTime={at}>{time(at)}</time>}
          </li>
        );
      })}
    </ol>
  );
}
