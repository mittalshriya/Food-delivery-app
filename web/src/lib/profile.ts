import type { Diet, Meta, Profile } from './types';

/** What the form holds. Diet and city start empty so nobody gets a wrong default. */
export interface ProfileDraft {
  diet: Diet | '';
  allergens: string[];
  city: string;
  address: string;
  budget: string;
}

export const emptyDraft: ProfileDraft = { diet: '', allergens: [], city: '', address: '', budget: '500' };

export const toDraft = ({ diet, allergens, city, address, budget }: Profile): ProfileDraft =>
  ({ diet, allergens, city, address, budget: String(budget) });

/** Uses the city's default point, unless the saved profile already has a point in that city. */
export function toProfile(draft: ProfileDraft, meta: Meta, saved?: Profile): Profile | null {
  const city = meta.cities.find((c) => c.name === draft.city);
  if (!city || !draft.diet) return null;
  const point = saved?.city === city.name ? saved : city;
  return {
    diet: draft.diet,
    allergens: draft.allergens,
    city: city.name,
    address: draft.address.trim(),
    lat: point.lat,
    lng: point.lng,
    budget: Number(draft.budget),
  };
}
