import type { Db } from '../db/index.js';
import type { SeedDish, SeedRestaurant } from '../db/seed.js';

export type Restaurant = SeedRestaurant;
export type Dish = SeedDish;

/** The dataset is static, so it is read once into memory. Carts, orders and profiles always come from the database. */
export class Catalogue {
  readonly restaurants = new Map<string, Restaurant>();
  readonly dishes = new Map<string, Dish>();
  readonly dishesByRestaurant = new Map<string, Dish[]>();
  cuisines: string[] = [];

  static async load(db: Db): Promise<Catalogue> {
    const c = new Catalogue();
    const rs = await db.query<Restaurant>('SELECT * FROM restaurants ORDER BY id');
    const ds = await db.query<Dish>('SELECT * FROM dishes ORDER BY id');
    for (const r of rs.rows) { c.restaurants.set(r.id, r); c.dishesByRestaurant.set(r.id, []); }
    for (const d of ds.rows) { c.dishes.set(d.id, d); c.dishesByRestaurant.get(d.restaurant_id)?.push(d); }
    c.cuisines = [...new Set(rs.rows.map((r) => r.cuisine))].sort();
    return c;
  }
}
