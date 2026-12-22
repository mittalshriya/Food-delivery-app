import { duration } from '../lib/format';
import type { ToolStep } from '../state/chatReducer';
import { Icon } from './ui';

const RUNNING: Record<string, string> = {
  search_restaurants: 'Searching restaurants',
  get_menu: 'Reading the menu',
  add_to_cart: 'Updating your ticket',
  view_cart: 'Reading your ticket',
  preview_order: 'Checking the order',
  place_order: 'Placing the order',
  track_order: 'Checking the order status',
  cancel_order: 'Cancelling the order',
};

/** Failed steps arrive as "CODE: what happened. Advice for the assistant." People only need the middle part. */
export function stepText(result: { ok: boolean; summary: string }): string {
  if (result.ok) return result.summary;
  const text = result.summary.replace(/^[A-Z][A-Z_]+: /, '');
  return /^.*?[.!](?=\s|$)/.exec(text)?.[0] ?? text;
}

/** One plain line per step. Each opens to show the tool, its arguments and its time. */
export function ToolTrace({ steps, live }: { steps: ToolStep[]; live: boolean }) {
  return (
    <ul className="trace" aria-label="What Genie did">
      {steps.map((step) => {
        const { result } = step;
        const state = result ? (result.ok ? 'ok' : 'failed') : live ? 'running' : 'unfinished';
        return (
          <li key={step.id} className={`trace-${state}`}>
            <details>
              <summary>
                <span className="trace-mark" aria-hidden="true">
                  {state === 'ok' && <Icon name="check" size={13} />}
                  {(state === 'failed' || state === 'unfinished') && <Icon name="close" size={13} />}
                </span>
                <span>{result ? stepText(result) : RUNNING[step.name] ?? step.name}</span>
                <Icon name="chevron" size={14} />
              </summary>
              <div className="trace-detail mono">
                <p>{step.name}{result && `, ${duration(result.duration_ms)}`}</p>
                <pre>{JSON.stringify(step.args, null, 2)}</pre>
              </div>
            </details>
          </li>
        );
      })}
    </ul>
  );
}
