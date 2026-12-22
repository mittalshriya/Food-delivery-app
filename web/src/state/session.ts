import { createContext, use } from 'react';
import type { Me, Meta } from '../lib/types';

export interface Session {
  me: Me;
  meta: Meta;
  setMe: (me: Me) => void;
  signOut: () => Promise<void>;
}
export const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const session = use(SessionContext);
  if (!session) throw new Error('useSession needs a signed-in user');
  return session;
}
