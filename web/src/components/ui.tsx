import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { VegType } from '../lib/types';

const ICONS = {
  send: 'M12 19V5M5.5 11.5 12 5l6.5 6.5',
  minus: 'M6 12h12',
  plus: 'M6 12h12M12 6v12',
  close: 'M6 6l12 12M18 6 6 18',
  check: 'M5 12.5 10 17.5 19 7',
  chevron: 'M9 6l6 6-6 6',
  down: 'M12 5v14M5.5 12.5 12 19l6.5-6.5',
  alert: 'M12 4v10M12 19.5v.01',
};

export function Icon({ name, size = 18 }: { name: keyof typeof ICONS; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="icon">
      <path d={ICONS[name]} />
    </svg>
  );
}

const VEG_LABEL: Record<VegType, string> = { veg: 'Veg', egg: 'Egg', nonveg: 'Non-veg' };

/** The square symbol printed on Indian food packs: a dot, or a triangle for non-veg. */
export function DietMark({ type, label = true }: { type: VegType; label?: boolean }) {
  return (
    <span className={`diet-mark diet-${type}`}>
      <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
        <rect x="1" y="1" width="14" height="14" rx="1.5" fill="#fff" stroke="currentColor" strokeWidth="1.75" />
        {type === 'nonveg'
          ? <path d="M8 4 12.2 11.6H3.8z" fill="currentColor" />
          : <circle cx="8" cy="8" r="3.6" fill="currentColor" />}
      </svg>
      {label && <span>{VEG_LABEL[type]}</span>}
    </span>
  );
}

export function Spice({ level }: { level: number }) {
  if (level <= 0) return <span className="spice">Not spicy</span>;
  return (
    <span className="spice">
      Spice {level}<span className="sr-only"> of 5</span>
      <span className="spice-pips" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((n) => <i key={n} className={n <= level ? 'on' : undefined} />)}
      </span>
    </span>
  );
}

export function Notice({ tone = 'plain', children, action }: {
  tone?: 'plain' | 'warn' | 'error'; children: ReactNode; action?: ReactNode;
}) {
  return (
    <div className={`notice notice-${tone}`} role={tone === 'error' ? 'alert' : undefined}>
      <div>{children}</div>
      {action}
    </div>
  );
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Notice tone="error" action={<button type="button" className="btn btn-small" onClick={onRetry}>Try again</button>}>
      {message}
    </Notice>
  );
}

export function Loading({ children }: { children: ReactNode }) {
  return <p className="loading" role="status">{children}</p>;
}

/** Two-step button for actions that cannot be undone. */
export function ConfirmButton({ label, question, confirm, keep, onConfirm, busy = false }: {
  label: ReactNode; question: string; confirm: string; keep: string; onConfirm: () => void; busy?: boolean;
}) {
  const [asking, setAsking] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const opened = useRef(false);
  useEffect(() => {
    if (asking) {
      opened.current = true;
      keepButton.current?.focus();
    } else if (opened.current) {
      trigger.current?.focus();
    }
  }, [asking]);

  if (!asking) {
    return (
      <button ref={trigger} type="button" className="btn btn-danger btn-small" onClick={() => setAsking(true)}>
        {label}
      </button>
    );
  }
  return (
    <div className="confirm-inline" role="group" aria-label={question}>
      <span>{question}</span>
      <button type="button" className="btn btn-danger-solid btn-small" disabled={busy} onClick={onConfirm}>
        {confirm}
      </button>
      <button ref={keepButton} type="button" className="btn btn-small" onClick={() => setAsking(false)}>{keep}</button>
    </div>
  );
}

export function CopyButton({ value, what }: { value: string; what: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const timer = window.setTimeout(() => setState('idle'), 2500);
    return () => window.clearTimeout(timer);
  }, [state]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setState('copied');
    } catch {
      setState('failed');
    }
  };
  return (
    <button type="button" className="btn btn-small copy" onClick={() => void copy()}>
      <span aria-live="polite">
        {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy blocked, select the text' : 'Copy'}
      </span>
      <span className="sr-only"> {what}</span>
    </button>
  );
}
