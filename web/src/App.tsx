import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LoadError, Loading } from './components/ui';
import { api, ApiError, setSignedOutHandler } from './lib/api';
import { useLoad, useOnline } from './lib/hooks';
import { Link, navigate, usePath } from './lib/router';
import type { Me } from './lib/types';
import { SignIn, SignUp } from './pages/Auth';
import { Chat } from './pages/Chat';
import { Connect } from './pages/Connect';
import { OrderDetail, Orders } from './pages/Orders';
import { Profile } from './pages/Profile';
import { forgetOrders } from './state/liveOrders';
import { SessionContext } from './state/session';
import { useWorkspace } from './state/useWorkspace';

const CHAT = { to: '/', label: 'Chat' };
const NAV = [CHAT, { to: '/orders', label: 'Orders' }, { to: '/profile', label: 'Profile' }, { to: '/connect', label: 'Connect' }];

/** Signed-in pages. Remounted for each user, so nothing carries over between accounts. */
function SignedIn() {
  const path = usePath();
  const online = useOnline();
  const workspace = useWorkspace();
  const first = useRef(true);
  const orderId = /^\/orders\/([^/]+)$/.exec(path)?.[1];
  const section = NAV.find((n) => n !== CHAT && path.startsWith(n.to)) ?? CHAT;

  useEffect(() => {
    document.title = `${section.label} | Genie by Twiggy`;
    window.scrollTo(0, 0);
    // Move screen reader and keyboard users to the new page, but not on first load.
    if (!first.current) document.getElementById('main')?.focus({ preventScroll: true });
    first.current = false;
  }, [path, section]);

  const page = () => {
    if (orderId) return <OrderDetail key={orderId} id={decodeURIComponent(orderId)} />;
    switch (path) {
      case '/orders': return <Orders />;
      case '/profile': return <Profile onSaved={() => void workspace.profileChanged()} />;
      case '/connect': return <Connect />;
      default: return <Chat workspace={workspace} />;
    }
  };

  return (
    <div className={`app ${section === CHAT ? 'app-chat' : ''}`}>
      <a className="skip" href="#main">Skip to content</a>
      <header className="top">
        <Link to="/" className="wordmark">Genie <span>by Twiggy</span></Link>
        <nav aria-label="Main">
          {NAV.map((n) => (
            <Link key={n.to} to={n.to} aria-current={n === section ? 'page' : undefined}>{n.label}</Link>
          ))}
        </nav>
      </header>
      <div role="status">
        {!online && <p className="offline">You are offline. Reconnect to carry on ordering.</p>}
      </div>
      {page()}
    </div>
  );
}

const loadMeta = () => api.meta();
/** Null means nobody is signed in, which is not an error. */
const loadMe = () => api.me().catch((error: unknown) => {
  if (error instanceof ApiError && error.status === 401) return null;
  throw error;
});

export function App() {
  const path = usePath();
  const { data: meta, error: metaError, reload: reloadMeta } = useLoad(loadMeta);
  const { data: me, error, reload, setData: setMe } = useLoad<Me | null>(loadMe);
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    setSignedOutHandler(() => {
      forgetOrders();
      setExpired(true);
      setMe(null);
      navigate('/', true);
    });
  }, [setMe]);

  const signOut = useCallback(async () => {
    await api.logout();
    forgetOrders();
    setMe(null);
    navigate('/', true);
  }, [setMe]);

  const session = useMemo(() => (me && meta ? { me, meta, setMe, signOut } : null), [me, meta, setMe, signOut]);

  if (error) return <main className="page"><h1>Genie</h1><LoadError message={error} onRetry={reload} /></main>;
  if (me === undefined) return <main className="page"><Loading>Opening Genie</Loading></main>;
  if (me === null) {
    const props = {
      meta, metaError, reloadMeta,
      onSignedIn: (next: Me) => {
        setExpired(false);
        setMe(next);
        navigate('/', true);
      },
    };
    return path === '/signup' ? <SignUp {...props} /> : <SignIn {...props} expired={expired} />;
  }
  if (!session) {
    return (
      <main className="page">
        {metaError ? <LoadError message={metaError} onRetry={reloadMeta} /> : <Loading>Opening Genie</Loading>}
      </main>
    );
  }
  return <SessionContext value={session}><SignedIn key={session.me.user.id} /></SessionContext>;
}
