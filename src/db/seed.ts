import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from './index.js';
import { SCHEMA } from './schema.js';

export interface SeedRestaurant {
  id: string; name: string; city: string; cuisine: string; description: string; lat: number; lng: number;
  rating: number; open_hours: string; is_open: boolean; price_band: number;
}
export interface SeedDish {
  id: string; restaurant_id: string; name: string; veg_type: 'veg' | 'egg' | 'nonveg'; jain_friendly: boolean;
  spice_level: number; allergens: string[]; price: number; prep_minutes: number; rating: number;
}

export async function applySchema(db: Db): Promise<void> {
  await db.exec(SCHEMA);
}

async function insertBatches(db: Db, table: string, cols: string[], rows: unknown[][], batch: number) {
  for (let i = 0; i < rows.length; i += batch) {
    const chunk = rows.slice(i, i + batch);
    const params: unknown[] = [];
    const values = chunk.map((r) => `(${r.map((v, c) => { params.push(v); return `$${params.length}${cols[c]!.endsWith('~') ? '::jsonb' : ''}`; }).join(',')})`);
    const names = cols.map((c) => c.replace('~', '')).join(',');
    const update = cols.slice(1).map((c) => c.replace('~', '')).map((c) => `${c}=EXCLUDED.${c}`).join(',');
    await db.query(`INSERT INTO ${table} (${names}) VALUES ${values.join(',')} ON CONFLICT (id) DO UPDATE SET ${update}`, params);
  }
}

/** Loads the organisers' dataset. Skips entirely when it is already loaded; otherwise upserts in batches. */
export async function seed(db: Db, dataDir: string): Promise<{ seeded: boolean }> {
  const restaurants: SeedRestaurant[] = JSON.parse(readFileSync(join(dataDir, 'restaurants.json'), 'utf8'));
  const dishes: SeedDish[] = JSON.parse(readFileSync(join(dataDir, 'dishes.json'), 'utf8'));
  const have = await db.query<{ r: number; d: number }>('SELECT (SELECT count(*) FROM restaurants)::int AS r, (SELECT count(*) FROM dishes)::int AS d');
  if (have.rows[0]!.r === restaurants.length && have.rows[0]!.d === dishes.length) return { seeded: false };

  await insertBatches(
    db, 'restaurants',
    ['id', 'name', 'city', 'cuisine', 'description', 'lat', 'lng', 'rating', 'open_hours', 'is_open', 'price_band'],
    restaurants.map((r) => [r.id, r.name, r.city, r.cuisine, r.description, r.lat, r.lng, r.rating, r.open_hours, r.is_open, r.price_band]),
    60,
  );
  await insertBatches(
    db, 'dishes',
    ['id', 'restaurant_id', 'name', 'veg_type', 'jain_friendly', 'spice_level', 'allergens~', 'price', 'prep_minutes', 'rating'],
    dishes.map((d) => [d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly, d.spice_level, JSON.stringify(d.allergens), d.price, d.prep_minutes, d.rating]),
    400,
  );
  return { seeded: true };
}
