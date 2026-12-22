import { expect, it } from 'vitest';
import { DEMO_PASSWORD, DEMO_USERS, ensureDemoUsers } from '../src/services/demo.js';
import { api, boot } from './helpers.js';

it('creates the public test logins once and restores their profiles', async () => {
  const app = await boot();
  await ensureDemoUsers(app.ctx);
  for (const u of DEMO_USERS) {
    const login = () => api(app.base, 'POST', '/api/auth/login', { body: { email: u.email, password: DEMO_PASSWORD } });
    const r = await login();
    expect(r.status).toBe(200);
    expect(r.json.profile).toMatchObject({ diet: u.profile.diet, allergens: [...u.profile.allergens], city: u.profile.city });
    const cookie = r.headers.get('set-cookie')!.split(';')[0]!;
    expect((await api(app.base, 'PUT', '/api/profile', { headers: { cookie }, body: { ...r.json.profile, allergens: [] } })).status).toBe(200);
    await ensureDemoUsers(app.ctx);
    expect((await login()).json.profile.allergens).toEqual([...u.profile.allergens]);
  }
  await app.stop();
});
