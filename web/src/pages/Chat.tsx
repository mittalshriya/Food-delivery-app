import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { OrderCard, PreviewCard } from '../components/ChatCards';
import { Ticket } from '../components/Ticket';
import { TicketSheet } from '../components/TicketSheet';
import { stepText, ToolTrace } from '../components/ToolTrace';
import { Icon, LoadError, Loading } from '../components/ui';
import { api } from '../lib/api';
import { allergen, DIETS, duration, list, money, plural } from '../lib/format';
import { useMediaQuery, useOnline } from '../lib/hooks';
import { Markdown } from '../lib/markdown';
import { Link } from '../lib/router';
import type { Usual } from '../lib/types';
import { isCurrent, type GenieTurn, type Turn } from '../state/chatReducer';
import { useSession } from '../state/session';
import type { Workspace } from '../state/useWorkspace';

const STARTERS = [
  'Something spicy under ₹300, here in 30 minutes',
  'Bhook lagi hai, ₹300 ke andar kuch teekha mangwa do',
  'Dinner for two, nothing too spicy',
  'What is the best rated place near me?',
];

function Reply({ turn, workspace, question, last, onSend, onChange }: {
  turn: GenieTurn;
  workspace: Workspace;
  question: string | undefined;
  last: boolean;
  onSend: (text: string) => void;
  onChange: () => void;
}) {
  const { chat, streaming, retry } = workspace;
  const live = turn.status === 'streaming';
  const waiting = live && turn.blocks.at(-1)?.kind !== 'text';
  return (
    <article className="reply" aria-label="Genie" aria-busy={live}>
      {turn.blocks.map((block, i) => {
        switch (block.kind) {
          case 'text': return <div key={i} className="prose"><Markdown text={block.text} /></div>;
          case 'tools': return <ToolTrace key={i} steps={block.steps} live={live} />;
          case 'order': return <OrderCard key={i} order={block.order} />;
          case 'preview': return (
            <PreviewCard key={i} preview={block.preview} busy={streaming} onSend={onSend} onChange={onChange}
              active={isCurrent(chat, block.preview)} />
          );
        }
      })}
      {waiting && <p className="thinking" aria-hidden="true"><i /><i /><i /></p>}
      {turn.status === 'stopped' && <p className="turn-note">You stopped this reply.</p>}
      {turn.error && (
        <div className="turn-error" role="alert">
          <p>{turn.error.message}</p>
          {last && question && (
            <button type="button" className="btn btn-small" disabled={streaming} onClick={() => retry(question)}>
              Try again
            </button>
          )}
        </div>
      )}
      {turn.usage && turn.usage.tool_calls > 0 && (
        <p className="turn-note">{plural(turn.usage.tool_calls, 'step')} in {duration(turn.usage.latency_ms)}</p>
      )}
    </article>
  );
}

function Welcome({ onPick, disabled }: { onPick: (text: string) => void; disabled: boolean }) {
  const { user, profile } = useSession().me;
  const [usual, setUsual] = useState<Usual | null>(null);
  useEffect(() => {
    let gone = false;
    // A shortcut only: if it cannot load, the other suggestions still work.
    api.usual().then((u) => { if (!gone) setUsual(u); }, () => undefined);
    return () => { gone = true; };
  }, []);
  return (
    <div className="welcome">
      <h1>What are you hungry for, {user.name.split(' ')[0]}?</h1>
      <p>
        Genie looks for {DIETS[profile.diet].label.toLowerCase()} food in {profile.city}
        {profile.allergens.length > 0 && <>, with no {list(profile.allergens.map(allergen))}</>}, and keeps
        {' '}{money(profile.budget)} in mind. <Link to="/profile">Change this</Link>
      </p>
      <ul className="starters" aria-label="Things to try">
        {usual && usual.items.length > 0 && (
          <li>
            <button type="button" disabled={disabled} onClick={() => onPick('my usual')}>
              Your usual: {list(usual.items.map((i) => `${i.quantity} x ${i.name}`))} from {usual.restaurant.name}, {money(usual.total)}
            </button>
          </li>
        )}
        {STARTERS.map((text) => (
          <li key={text}><button type="button" disabled={disabled} onClick={() => onPick(text)}>{text}</button></li>
        ))}
      </ul>
    </div>
  );
}

function Composer({ workspace, onSend, inputRef }: {
  workspace: Workspace; onSend: (text: string) => void; inputRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const [text, setText] = useState('');
  const online = useOnline();
  const { streaming, stop, chat } = workspace;
  const ready = text.trim() !== '' && online && !streaming && chat.history === 'ready';

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text, inputRef]);

  const submit = () => {
    if (!ready) return;
    onSend(text.trim());
    setText('');
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    submit();
  };
  return (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <label className="sr-only" htmlFor="message">Message Genie</label>
      <textarea id="message" ref={inputRef} rows={1} maxLength={2000} value={text} enterKeyHint="send"
        placeholder="What are you craving?" onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown} />
      {streaming
        ? <button key="stop" type="button" className="btn btn-ink" onClick={stop}>Stop</button>
        : <button key="send" type="submit" className="btn btn-primary" aria-disabled={!ready}>Send</button>}
    </form>
  );
}

/** What a screen reader hears once a reply is complete. */
function spoken(turn: Turn | undefined): string {
  if (turn?.role !== 'assistant') return '';
  return turn.blocks.map((b) => {
    if (b.kind === 'text') return b.text.replaceAll('**', '');
    if (b.kind === 'preview') return `${b.preview.step === 2 ? 'Second check' : 'Order check'} ready. Total ${money(b.preview.total)}.`;
    return '';
  }).join(' ');
}

export function Chat({ workspace }: { workspace: Workspace }) {
  const { chat, streaming, send } = workspace;
  const wide = useMediaQuery('(min-width: 960px)');
  const online = useOnline();
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const pinned = useRef(true);
  const lastTop = useRef(0);
  const [away, setAway] = useState(false);

  const focusComposer = () => input.current?.focus();
  const toEnd = () => {
    const el = scroller.current;
    pinned.current = true;
    if (el) el.scrollTop = el.scrollHeight;
  };
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    // New content also moves the end away, so only an upward scroll lets go of it.
    if (atEnd) pinned.current = true;
    else if (el.scrollTop < lastTop.current) pinned.current = false;
    lastTop.current = el.scrollTop;
    setAway(!pinned.current);
  };
  const sendAndFollow = (text: string) => {
    pinned.current = true;
    send(text);
  };
  // Follow the reply unless the reader has scrolled up. Watching sizes also covers a
  // rotated screen, an opening keyboard and a live order card that grows.
  useEffect(() => {
    const el = scroller.current;
    if (!el?.firstElementChild) return;
    const observer = new ResizeObserver(() => { if (pinned.current) toEnd(); });
    observer.observe(el);
    observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { if (pinned.current) toEnd(); }, [chat.turns]);

  const last = chat.turns.at(-1);
  const lastBlock = last?.role === 'assistant' ? last.blocks.at(-1) : undefined;
  const lastStep = lastBlock?.kind === 'tools' ? lastBlock.steps.at(-1) : undefined;
  const isRestored = last?.id.startsWith('h') ?? true;
  const announcement = streaming ? (lastStep?.result ? stepText(lastStep.result) : 'Genie is replying') : isRestored ? '' : spoken(last);

  return (
    <div className="desk">
      <main className="chat" id="main" tabIndex={-1}>
        {/* Focusable so the conversation can be scrolled from the keyboard. */}
        <div className="chat-scroll" ref={scroller} onScroll={onScroll} role="region" aria-label="Conversation" tabIndex={0}>
          <div className="chat-column">
            {chat.history === 'loading' && <Loading>Loading your chat</Loading>}
            {chat.history === 'error' && (
              <LoadError message="Your chat could not be loaded. Check your connection and try again."
                onRetry={workspace.reloadHistory} />
            )}
            {chat.history === 'ready' && chat.turns.length === 0 && (
              <Welcome onPick={sendAndFollow} disabled={!online || streaming} />
            )}
            {chat.turns.length > 0 && <h1 className="sr-only">Chat with Genie</h1>}
            {chat.turns.map((turn, i) => {
              if (turn.role === 'user') {
                return <p key={turn.id} className="said"><span className="sr-only">You said: </span>{turn.text}</p>;
              }
              const before = chat.turns[i - 1];
              return (
                <Reply key={turn.id} turn={turn} workspace={workspace} last={turn === last}
                  onSend={sendAndFollow} onChange={focusComposer}
                  question={before?.role === 'user' ? before.text : undefined} />
              );
            })}
          </div>
        </div>
        <p className="sr-only" aria-live="polite">{announcement}</p>
        <div className="chat-foot">
          {away && (
            <button type="button" className="btn btn-small jump" onClick={toEnd}><Icon name="down" size={15} />Latest</button>
          )}
          <Composer workspace={workspace} onSend={sendAndFollow} inputRef={input} />
          {chat.turns.length > 0 && (
            <button type="button" className="text-button new-chat" onClick={() => { workspace.newChat(); focusComposer(); }}>
              Start a new chat
            </button>
          )}
        </div>
      </main>
      {wide ? (
        <aside className="ticket-side" aria-label="Your ticket">
          <div className="hang">
            <div className="rail" aria-hidden="true" />
            <Ticket workspace={workspace} onAsk={toEnd} />
          </div>
        </aside>
      ) : <TicketSheet workspace={workspace} />}
    </div>
  );
}
