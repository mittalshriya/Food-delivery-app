import { useState, type FormEvent } from 'react';
import { ProfileFields } from '../components/ProfileFields';
import { Notice } from '../components/ui';
import { api } from '../lib/api';
import { messageOf } from '../lib/hooks';
import { toDraft, toProfile } from '../lib/profile';
import { useSession } from '../state/session';

export function Profile({ onSaved }: { onSaved: () => void }) {
  const { me, meta, setMe, signOut } = useSession();
  const [draft, setDraft] = useState(() => toDraft(me.profile));
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const profile = toProfile(draft, meta, me.profile);
    if (!profile || state === 'saving') return;
    setState('saving');
    setError(null);
    try {
      const next = await api.saveProfile(profile);
      setMe(next);
      setDraft(toDraft(next.profile));
      setState('saved');
      onSaved();
    } catch (cause) {
      setError(messageOf(cause));
      setState('idle');
    }
  };
  const leave = () => {
    signOut().catch((cause: unknown) => setSignOutError(`You are still signed in. ${messageOf(cause)}`));
  };

  return (
    <main className="page" id="main" tabIndex={-1}>
      <h1>Profile</h1>
      <p className="page-intro">
        These rules apply to every order you place, with Genie or a connected assistant.
      </p>
      <form className="form" onSubmit={(e) => void save(e)}>
        <ProfileFields meta={meta} value={draft} onChange={(next) => { setDraft(next); setState('idle'); }} />
        {error && <Notice tone="error">{error}</Notice>}
        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={state === 'saving'}>
            {state === 'saving' ? 'Saving' : 'Save changes'}
          </button>
          <span role="status" className="saved">{state === 'saved' && 'Changes saved.'}</span>
        </div>
      </form>
      <section>
        <h2>Account</h2>
        <p>Signed in as {me.user.name}, {me.user.email}.</p>
        {signOutError && <Notice tone="error">{signOutError}</Notice>}
        <button type="button" className="btn" onClick={leave}>Sign out</button>
      </section>
    </main>
  );
}
