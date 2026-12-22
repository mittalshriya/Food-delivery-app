import { z } from 'zod';

// ---- inputs ----
export const searchInput = z.object({
  query: z.string().optional().describe('Free text. Words are matched (case-insensitive, plurals ok) against dish names, cuisine and restaurant names, e.g. "paneer", "biryani", "dosa". Leave out to browse. Do not put diet, price or spice words here; use the filters.'),
  cuisine: z.string().optional().describe('One cuisine: South Indian, North Indian, Chinese, Biryani, Street Food, Desserts, Healthy or Seafood. Case-insensitive.'),
  veg_only: z.boolean().optional().describe('Only vegetarian dishes. The user diet and allergies are always applied on top of this.'),
  max_price: z.number().optional().describe('Highest price in rupees for one dish (per dish, not the order total).'),
  min_rating: z.number().optional().describe('Minimum restaurant rating, 0 to 5.'),
  max_eta_minutes: z.number().optional().describe('Longest acceptable delivery time in minutes (prep time plus travel to the user address).'),
  min_spice: z.number().optional().describe('Minimum spice level, 0 (not spicy) to 5 (very spicy). "Spicy" is about 3 or more; "mild" means max_spice 2.'),
  max_spice: z.number().optional().describe('Maximum spice level, 0 to 5.'),
  avoid_allergens: z.array(z.string()).optional().describe('Extra allergens to avoid for this search, for example ["peanut"] or ["nuts"] (nuts means peanut and tree_nut). Allowed: dairy (milk), gluten (wheat), soy, peanut, tree_nut, egg, shellfish. This only adds to the allergies saved in the user profile; it can never remove one.'),
  sort: z.string().optional().describe('relevance (default), rating, price_low, price_high, eta or spice.'),
  limit: z.number().optional().describe('Maximum restaurants to return, 1 to 50. Default 10.'),
});

export const menuInput = z.object({
  restaurant_id: z.string().describe('Restaurant id such as "R001", from search_restaurants. The exact restaurant name also works.'),
});

export const addInput = z.object({
  dish_id: z.string().describe('Dish id such as "D0001", from search_restaurants or get_menu. Always identify dishes by id: the same dish name can appear twice in a restaurant at different prices.'),
  quantity: z.number().optional().describe('Whole number of portions. Default 1. With mode "add" this many are added; with mode "set" it becomes the new quantity (0 removes the dish). Maximum 50.'),
  mode: z.string().optional().describe('"add" (default) adds quantity to what is already in the cart. "set" replaces the quantity; use it for "make it two" or to remove a dish with quantity 0.'),
  replace_cart: z.boolean().optional().describe('Set true only if the user agreed to throw away the current cart and start a new one from a different restaurant. Default false.'),
  replace_dish_id: z.string().optional().describe('To swap: the id of the dish already in the cart that this one replaces. It is removed in the same step, and its quantity is kept unless you give one. Always use this when the user asks to swap, replace or change a dish.'),
  avoid_allergens: z.array(z.string()).optional().describe('Extra allergens the user wants avoided for this order, for example ["peanut"]. They stay on the cart until it is emptied or an order is placed. This can only add restrictions, never remove saved allergies. If a dish already in the cart would break the new restriction the call fails and names the dish.'),
});

export const previewInput = z.object({
  max_total: z.number().optional().describe('A price limit the user stated for the whole order in rupees, for example 300 for "under 300". If the cart total is higher the call fails with OVER_LIMIT. Leave out if the user gave no limit.'),
});

export const placeInput = z.object({
  confirmation_id: z.string().describe('The confirmation_id returned by preview_order (or by an earlier place_order that asked for a second confirmation). Only use an id the tool returned, and only after the user said yes to the summary that went with it.'),
});

export const trackInput = z.object({
  order_id: z.string().optional().describe('Order id such as "TW-ABCD2345". Leave out for the most recent order.'),
});

export const cancelInput = z.object({
  order_id: z.string().describe('Order id to cancel. Only orders in PLACED or ACCEPTED status can be cancelled.'),
});

// ---- outputs ----
const warning = z.object({ code: z.string(), message: z.string() });
const cartItem = z.object({
  dish_id: z.string(), name: z.string(), veg_type: z.string(), spice_level: z.number(), allergens: z.array(z.string()),
  unit_price: z.number(), quantity: z.number(), line_total: z.number(),
});
export const cartOutput = z.object({
  restaurant: z.object({ id: z.string(), name: z.string(), cuisine: z.string(), is_open: z.boolean() }).nullable(),
  items: z.array(cartItem),
  total: z.number().describe('Rupees.'),
  item_count: z.number(),
  eta_minutes: z.number().nullable(),
  avoid_allergens: z.array(z.string()),
  warnings: z.array(warning),
});

const dish = z.object({
  id: z.string(), restaurant_id: z.string(), name: z.string(), veg_type: z.string(), jain_friendly: z.boolean(), spice_level: z.number(),
  allergens: z.array(z.string()), price: z.number(), prep_minutes: z.number(), rating: z.number(), eta_minutes: z.number(),
});
const restaurant = z.object({
  id: z.string(), name: z.string(), cuisine: z.string(), city: z.string(), rating: z.number(), is_open: z.boolean(), price_band: z.number(),
  open_hours: z.string(), distance_km: z.number(),
});

export const searchOutput = z.object({
  city: z.string(),
  count: z.number().describe('Restaurants with at least one safe matching dish.'),
  restaurants: z.array(restaurant.extend({ dishes: z.array(dish), dishes_total: z.number() })),
  hidden: z.object({ diet: z.number(), allergen: z.number(), closed: z.number(), price: z.number(), eta: z.number(), spice: z.number() })
    .describe('Matching dishes left out, by the first reason that applied. Use this to explain an empty result.'),
  matched_before_filters: z.number(),
  applied: z.record(z.string(), z.unknown()),
  message: z.string(),
});

export const menuOutput = z.object({
  restaurant: restaurant.extend({ deliverable: z.boolean(), travel_minutes: z.number() }),
  dishes: z.array(dish.extend({ allowed: z.boolean(), blocked_reasons: z.array(warning) })),
  warnings: z.array(warning),
});

export const previewOutput = z.object({
  confirmation_id: z.string(),
  step: z.number().describe('1 for the first confirmation, 2 for the second one required above the high-value threshold.'),
  expires_at: z.string(),
  restaurant: z.object({ id: z.string(), name: z.string() }),
  items: z.array(z.object({
    dish_id: z.string(), name: z.string(), veg_type: z.string(), spice_level: z.number(), allergens: z.array(z.string()),
    unit_price: z.number(), quantity: z.number(), line_total: z.number(),
  })),
  total: z.number(),
  address: z.string(),
  eta_minutes: z.number(),
  warnings: z.array(warning),
  message: z.string(),
});

export const orderOutput = z.object({
  id: z.string(),
  status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']),
  restaurant: z.object({ id: z.string(), name: z.string() }),
  items: z.array(z.object({ dish_id: z.string(), name: z.string(), unit_price: z.number(), quantity: z.number(), line_total: z.number() })),
  total: z.number(),
  address: z.string(),
  eta_minutes: z.number(),
  placed_at: z.string(),
  cancellable: z.boolean(),
  history: z.array(z.object({ status: z.string(), at: z.string() })),
});

export const placeOutput = z.object({
  status: z.enum(['placed', 'needs_second_confirmation']),
  message: z.string(),
  order: orderOutput.optional().describe('Present when status is placed.'),
  confirmation_id: z.string().optional().describe('Present when status is needs_second_confirmation: the id to use after the user confirms again.'),
  step: z.number().optional(),
  expires_at: z.string().optional(),
  total: z.number().optional(),
  preview: previewOutput.optional(),
});
