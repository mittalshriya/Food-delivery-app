import type { Ctx } from '../ctx.js';
import { AppError } from '../domain/errors.js';
import { signup } from './auth.js';
import { updateProfile } from './profile.js';

/** Public test logins, listed in the README. They hold no private data. */
export const DEMO_PASSWORD = 'genie-demo-2026';
export const DEMO_USERS = [
  { email: 'veg@demo.twiggygenie.app', name: 'Asha', profile: { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', address: '12 MG Road', budget: 500 } },
  { email: 'nonveg@demo.twiggygenie.app', name: 'Kabir', profile: { diet: 'nonveg', allergens: ['shellfish'], city: 'Chennai', address: '4 Marina Road', budget: 800 } },
] as const;

/** Creates the test logins once, and puts their profiles back to the documented values at every start. */
export async function ensureDemoUsers(ctx: Ctx): Promise<void> {
  for (const u of DEMO_USERS) {
    const found = await ctx.db.query<{ id: string }>('SELECT id FROM users WHERE email=$1', [u.email]);
    if (found.rows[0]) { await updateProfile(ctx, found.rows[0].id, u.profile); continue; }
    try { await signup(ctx, { ...u, password: DEMO_PASSWORD }); } catch (e) {
      if (!(e instanceof AppError && e.code === 'EMAIL_TAKEN')) throw e; // two servers starting together
    }
  }
}
