import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ProfileFields } from '../components/ProfileFields';
import { Paper } from '../components/Ticket';
import { DietMark, LoadError, Loading, Notice } from '../components/ui';
import { api } from '../lib/api';
import { allergen, DIETS, list, money } from '../lib/format';
import { messageOf } from '../lib/hooks';
import { emptyDraft, toProfile } from '../lib/profile';
import { Link } from '../lib/router';
import type { Me, Meta } from '../lib/types';

interface AuthProps {
  meta: Meta | undefined;
  metaError: string | undefined;
  reloadMeta: () => void;
  onSignedIn: (me: Me) => void;
}

function Frame({ side, children }: { side: ReactNode; children: ReactNode }) {
  return (
    <div className="auth">
      <div className="auth-side">
        <Link to="/" className="wordmark">Genie <span>by Twiggy</span></Link>
        {side}
      </div>
      <main className="auth-main">{children}</main>
    </div>
  );
}

function useSubmit(work: () => Promise<void>) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    work().catch((cause: unknown) => {
      setError(messageOf(cause));
      setBusy(false);
    });
  };
  return { error, busy, submit };
}

export function SignIn({ meta, onSignedIn, expired }: AuthProps & { expired: boolean }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { error, busy, submit } = useSubmit(async () => {
    await api.login(email.trim(), password);
    onSignedIn(await api.me());
  });
  useEffect(() => { document.title = 'Genie by Twiggy'; }, []);

  return (
    <Frame side={
      <div className="pitch">
        <h1>Say what you’re craving. Genie writes the ticket.</h1>
        <p>Order from Twiggy restaurants by chatting, in English or Hinglish.</p>
        {!expired && <ul>
          <li>Your diet and allergies are checked on every dish.</li>
          <li>You see the full order before anything is placed.</li>
          <li>Orders above {money(2000)} are checked twice.</li>
        </ul>}
        {meta && <p className="pitch-cities">Delivering in {list(meta.cities.map((c) => c.name))}.</p>}
      </div>
    }>
      <div className="hang">
        <div className="rail" aria-hidden="true" />
        <Paper>
          <header className="ticket-head"><h2>Sign in</h2></header>
          {expired && <Notice tone="warn">You were signed out. Sign in to carry on.</Notice>}
          <form onSubmit={submit} className="form">
            <div className="field">
              <label htmlFor="email">Email</label>
              <input id="email" type="email" required autoComplete="email" value={email}
                onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="password">Password</label>
              <input id="password" type="password" required autoComplete="current-password" value={password}
                onChange={(e) => setPassword(e.target.value)} />
            </div>
            {error && <Notice tone="error">{error}</Notice>}
            <button type="submit" className="btn btn-primary btn-wide" disabled={busy}>
              {busy ? 'Signing in' : 'Sign in'}
            </button>
          </form>
          <div className="tear" aria-hidden="true" />
          <p className="auth-switch">New here? <Link to="/signup">Create an account</Link></p>
        </Paper>
      </div>
    </Frame>
  );
}

export function SignUp({ meta, metaError, reloadMeta, onSignedIn }: AuthProps) {
  const [step, setStep] = useState<1 | 2>(1);
  const [account, setAccount] = useState({ name: '', email: '', password: '' });
  const [draft, setDraft] = useState(emptyDraft);
  const heading = useRef<HTMLHeadingElement>(null);
  const { error, busy, submit } = useSubmit(async () => {
    const profile = meta && toProfile(draft, meta);
    if (!profile) return;
    onSignedIn(await api.signup({
      email: account.email.trim(), name: account.name.trim(), password: account.password, profile,
    }));
  });
  useEffect(() => {
    document.title = 'Create your account | Genie by Twiggy';
    window.scrollTo(0, 0);
    heading.current?.focus();
  }, [step]);

  const field = (key: keyof typeof account) => ({
    value: account[key],
    required: true,
    onChange: (e: { target: { value: string } }) => setAccount({ ...account, [key]: e.target.value }),
  });
  const deliverTo = [draft.address.trim(), draft.city].filter(Boolean).join(', ');

  return (
    <Frame side={
      // Mirrors the form for sighted users, so screen readers skip it.
      <div className="hang signup-ticket" aria-hidden="true">
        <div className="rail" />
        <Paper>
          <div className="ticket-head">
            <p className="ticket-title">{account.name.trim() || 'Your name'}</p>
            <p>These go with every order</p>
          </div>
          <dl className="standing">
            <div>
              <dt>Eats</dt>
              <dd>
                {draft.diet ? <>{DIETS[draft.diet].label} {DIETS[draft.diet].marks.map((m) => <DietMark key={m} type={m} label={false} />)}</> : <i />}
              </dd>
            </div>
            <div><dt>Never</dt><dd>{draft.allergens.length ? list(draft.allergens.map(allergen)) : <i />}</dd></div>
            <div><dt>Deliver to</dt><dd>{deliverTo || <i />}</dd></div>
            <div><dt>Budget</dt><dd className="mono">{Number(draft.budget) > 0 ? money(Number(draft.budget)) : <i />}</dd></div>
          </dl>
        </Paper>
      </div>
    }>
      <div className="signup">
        <p className="hint">Step {step} of 2</p>
        <h1 ref={heading} tabIndex={-1}>{step === 1 ? 'Create your account' : 'How you eat'}</h1>
        {step === 1 && (
          <form className="form" onSubmit={(e) => { e.preventDefault(); setStep(2); }}>
            <div className="field">
              <label htmlFor="name">Name</label>
              <input id="name" type="text" maxLength={80} autoComplete="name" {...field('name')} />
            </div>
            <div className="field">
              <label htmlFor="new-email">Email</label>
              <input id="new-email" type="email" autoComplete="email" {...field('email')} />
            </div>
            <div className="field">
              <label htmlFor="new-password">Password</label>
              <input id="new-password" type="password" minLength={8} maxLength={200} autoComplete="new-password"
                aria-describedby="password-hint" {...field('password')} />
              <p className="hint" id="password-hint">At least 8 characters.</p>
            </div>
            <div className="form-actions">
              <button type="submit" className="btn btn-primary">Next: how you eat</button>
            </div>
          </form>
        )}
        {step === 2 && !meta && (metaError
          ? <LoadError message={metaError} onRetry={reloadMeta} />
          : <Loading>Loading cities</Loading>)}
        {step === 2 && meta && (
          <form className="form" onSubmit={submit}>
            <ProfileFields meta={meta} value={draft} onChange={setDraft} />
            {error && <Notice tone="error">{error}</Notice>}
            <div className="form-actions">
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Creating account' : 'Create account'}
              </button>
              <button type="button" className="btn" onClick={() => setStep(1)}>Back</button>
            </div>
          </form>
        )}
        <p className="auth-switch">Already have an account? <Link to="/">Sign in</Link></p>
      </div>
    </Frame>
  );
}
