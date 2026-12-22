import type { Ctx } from '../ctx.js';
import type { Queryable } from '../db/index.js';
import { notFound, validation } from '../domain/errors.js';
import { CITY_CENTRES, normalizeAllergens, normalizeCity, normalizeDiet, type Allergen, type City, type Diet } from '../domain/vocab.js';

export interface Profile {
  diet: Diet; allergens: Allergen[]; city: City; address: string; lat: number; lng: number; budget: number;
}
export interface ProfileInput {
  diet?: Diet; allergens?: Allergen[]; city?: City; address?: string; lat?: number; lng?: number; budget?: number;
}

function numberField(v: unknown, field: string, min: number, max: number, integer = false): number {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) {
    throw validation(`${field} must be ${integer ? 'a whole number' : 'a number'} between ${min} and ${max}.`, { field });
  }
  return n;
}

/** Validates and normalises a profile body. Unknown diet, allergen or city values are errors, never dropped. */
export function parseProfileInput(body: unknown, opts: { requireDiet?: boolean; requireCity?: boolean } = {}): ProfileInput {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw validation('Profile must be a JSON object.');
  const b = body as Record<string, unknown>;
  const out: ProfileInput = {};
  if (b.diet !== undefined && b.diet !== null) out.diet = normalizeDiet(b.diet);
  else if (opts.requireDiet) throw validation(`diet is required. Use one of: veg, jain, eggetarian, nonveg.`, { field: 'diet', allowed: ['veg', 'jain', 'eggetarian', 'nonveg'] });
  if (b.city !== undefined && b.city !== null) out.city = normalizeCity(b.city);
  else if (opts.requireCity) throw validation('city is required. Use one of: Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune.', { field: 'city' });
  if (b.allergens !== undefined) out.allergens = normalizeAllergens(b.allergens);
  if (b.budget !== undefined && b.budget !== null) out.budget = numberField(b.budget, 'budget', 1, 1_000_000, true);
  if (b.address !== undefined && b.address !== null) {
    if (typeof b.address !== 'string' || b.address.length > 300) throw validation('address must be text up to 300 characters.', { field: 'address' });
    out.address = b.address.trim();
  }
  if (b.lat !== undefined && b.lat !== null) out.lat = numberField(b.lat, 'lat', -90, 90);
  if (b.lng !== undefined && b.lng !== null) out.lng = numberField(b.lng, 'lng', -180, 180);
  if ((out.lat === undefined) !== (out.lng === undefined)) throw validation('Send lat and lng together.', { field: 'lat' });
  return out;
}

const defaultAddress = (city: City) => `Central ${city} (default delivery point)`;

export async function createProfile(q: Queryable, ctx: Pick<Ctx, 'now' | 'config'>, userId: string, input: ProfileInput): Promise<Profile> {
  const city = input.city!;
  const centre = CITY_CENTRES[city];
  const p: Profile = {
    diet: input.diet!, allergens: input.allergens ?? [], city,
    address: input.address || defaultAddress(city),
    lat: input.lat ?? centre.lat, lng: input.lng ?? centre.lng,
    budget: input.budget ?? ctx.config.defaultBudget,
  };
  await q.query(
    'INSERT INTO profiles (user_id,diet,allergens,city,address,lat,lng,budget,updated_at) VALUES ($1,$2,$3::jsonb,$4,$5,$6,$7,$8,$9)',
    [userId, p.diet, JSON.stringify(p.allergens), p.city, p.address, p.lat, p.lng, p.budget, ctx.now()],
  );
  return p;
}

export async function getProfile(q: Queryable, userId: string, forUpdate = false): Promise<Profile> {
  const r = await q.query<Profile>(
    `SELECT diet,allergens,city,address,lat,lng,budget FROM profiles WHERE user_id=$1${forUpdate ? ' FOR UPDATE' : ''}`, [userId],
  );
  const p = r.rows[0];
  if (!p) throw notFound('Profile');
  return p;
}

/** Partial update. Changing diet, allergens or address changes every cart fingerprint, so older confirmations stop working. */
export async function updateProfile(ctx: Ctx, userId: string, body: unknown): Promise<Profile> {
  const input = parseProfileInput(body);
  return ctx.db.tx(async (q) => {
    await q.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [userId]);
    const cur = await getProfile(q, userId);
    const city = input.city ?? cur.city;
    const cityChanged = city !== cur.city;
    const centre = CITY_CENTRES[city];
    const next: Profile = {
      diet: input.diet ?? cur.diet,
      allergens: input.allergens ?? cur.allergens,
      city,
      address: input.address || (cityChanged ? defaultAddress(city) : cur.address),
      lat: input.lat ?? (cityChanged ? centre.lat : cur.lat),
      lng: input.lng ?? (cityChanged ? centre.lng : cur.lng),
      budget: input.budget ?? cur.budget,
    };
    await q.query(
      'UPDATE profiles SET diet=$2,allergens=$3::jsonb,city=$4,address=$5,lat=$6,lng=$7,budget=$8,updated_at=$9 WHERE user_id=$1',
      [userId, next.diet, JSON.stringify(next.allergens), next.city, next.address, next.lat, next.lng, next.budget, ctx.now()],
    );
    return next;
  });
}
