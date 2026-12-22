import { useEffect, useRef } from 'react';
import { cartSummary, STATUS_LABEL } from '../lib/format';
import { useLiveOrder } from '../state/liveOrders';
import type { Workspace } from '../state/useWorkspace';
import { Ticket } from './Ticket';
import { Icon } from './ui';

/** Small screens: a bar with count and total that opens the ticket in a sheet. */
export function TicketSheet({ workspace }: { workspace: Workspace }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const summary = cartSummary(workspace.cart);
  const order = useLiveOrder(workspace.activeOrderId);
  const showOrder = summary.empty && order;
  const close = () => dialog.current?.close();

  // A tap on the backdrop lands on the dialog element itself.
  useEffect(() => {
    const el = dialog.current;
    const onClick = (e: MouseEvent) => { if (e.target === el) el?.close(); };
    el?.addEventListener('click', onClick);
    return () => el?.removeEventListener('click', onClick);
  }, []);

  return (
    <>
      <button type="button" className="ticket-bar" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
        <span>{showOrder ? 'Your order' : 'Your ticket'}</span>
        <span className="ticket-bar-value">
          {showOrder ? STATUS_LABEL[order.status] : summary.empty ? 'Empty' : (
            <>{summary.count}<strong className="mono">{summary.total}</strong></>
          )}
        </span>
        <Icon name="chevron" />
      </button>
      <dialog ref={dialog} className="sheet" aria-label="Your ticket">
        <div className="sheet-inner">
          <button type="button" className="btn btn-small sheet-close" onClick={close}>Back to chat</button>
          <Ticket workspace={workspace} onAsk={close} />
        </div>
      </dialog>
    </>
  );
}
