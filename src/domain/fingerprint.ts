import { createHash } from 'node:crypto';

export interface FingerprintInput {
  userId: string;
  restaurantId: string;
  items: { dish_id: string; quantity: number; unit_price: number }[];
  address: string;
  lat: number;
  lng: number;
  diet: string;
  allergens: string[];
  avoid: string[];
  total: number;
}

/** Binds a confirmation to user, exact cart, prices, address and restrictions. */
export function fingerprint(i: FingerprintInput): string {
  const canon = {
    u: i.userId,
    r: i.restaurantId,
    i: [...i.items].sort((a, b) => a.dish_id.localeCompare(b.dish_id)).map((x) => [x.dish_id, x.quantity, x.unit_price]),
    a: [i.address, i.lat, i.lng],
    d: i.diet,
    al: [...i.allergens].sort(),
    av: [...i.avoid].sort(),
    t: i.total,
  };
  return createHash('sha256').update(JSON.stringify(canon)).digest('hex');
}
