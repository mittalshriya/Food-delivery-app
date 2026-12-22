# Architecture: Twiggy Genie

One always-on Node service serves the Commerce API, the MCP server, the Genie agent and the built web app. Postgres holds all state.

```mermaid
flowchart LR
  A["Any MCP client<br>Claude, Cursor, Inspector"] -- bearer token --> M["/mcp<br>8 tools"]
  W["Web app<br>React"] -- session cookie --> H["/api<br>REST and streams"]
  H --> G["Genie agent<br>prompt, tool loop, yes gate"]
  G -- "10-minute token" --> M
  G <--> L["Gemini<br>with a backup model"]
  M --> S["Services<br>every rule lives here"]
  H --> S
  S --> D[("Postgres")]
  T["Order simulator"] --> S
```

## Tech stack

- **Language:** TypeScript on Node 24, ES modules.
- **Server:** Express 5, zod 4.
- **MCP:** `@modelcontextprotocol/server`, `/express`, `/node`, `/client` (v2). Stateless; serves 2026-07-28 clients and older `initialize` clients on the same URL.
- **Agent:** Vercel AI SDK (`ai`, `@ai-sdk/google`) with Gemini. Model set by `GEMINI_MODEL`; `GEMINI_BACKUP_MODEL` takes over while it is busy, or if it stays silent for 10 seconds.
- **Database:** Postgres (Neon) through `pg` in production. PGlite (Postgres in-process) for local runs and tests. Same SQL for both.
- **Web:** React 19 and Vite, in its own `web/` package.
- **Tests:** Vitest, ESLint, `tsc`.

## Folder structure

```
data/            organisers' dataset, unmodified
src/
  config.ts      env parsing and tunable constants
  app.ts         builds the Express app; index.ts starts it
  db/            connection adapter, schema, seed
  domain/        pure rules: diet, allergens, ETA, fingerprint, errors
  services/      auth, profile, catalogue, cart, checkout, orders, simulator
  mcp/           tool schemas and handlers (thin wrappers over services)
  agent/         prompt, loop, confirmation gate, conversation store
  http/          routes, auth middleware, rate limits
web/             React app
evals/           eval runner, extra cases, results
tests/           unit, service, MCP and agent tests
```

## Data model

- `users`, `profiles` (diet, allergens, city, address, lat, lng, budget), `tokens` (SHA-256 hash only, kind, expiry, revoked).
- `restaurants`, `dishes`: dataset ids are the primary keys.
- `carts` (one per user, one restaurant, extra allergens), `cart_items`.
- `confirmations`: user, fingerprint, snapshot, total, step (1 or 2), status, expiry.
- `orders` (`confirmation_id` unique), `order_items` (price snapshot), `order_events`.
- `conversations`, `messages`.

```mermaid
erDiagram
  users ||--|| profiles : has
  users ||--o{ tokens : holds
  users ||--o| carts : fills
  carts ||--|{ cart_items : contains
  restaurants ||--|{ dishes : serves
  dishes ||--o{ cart_items : "added as"
  users ||--o{ confirmations : previews
  confirmations ||--o| orders : "becomes one"
  orders ||--|{ order_items : contains
  orders ||--|{ order_events : logs
  users ||--o{ conversations : chats
  conversations ||--|{ messages : holds
```

Every cart, order, confirmation and conversation query is filtered by `user_id`. Another user's id gives the same `NOT_FOUND` as an id that does not exist.

## Rules enforced in services

MCP, HTTP and Genie all call the same functions, so no path skips a rule.

| Rule | Where |
|---|---|
| Diet and allergens | add to cart, preview, place |
| `is_open` | add to cart, preview, place |
| Same city as the user | search; warning on add; blocked on preview and place |
| One restaurant per cart | add to cart (`replace_cart: true` to switch) |
| Stated price limit | `max_total` on preview |
| Default budget | warning in preview |
| Above ₹2,000 | place returns a second confirmation id and creates no order |
| Delivery address | always read from the profile, never a tool argument |

**ETA** = longest prep time + haversine distance ÷ 25 km/h, rounded up.

**Confirmation:** `preview_order` stores a fingerprint of user, items, prices, address and restrictions. `place_order` runs in one transaction: lock the cart and confirmation, check owner, status, expiry and fingerprint, re-check every rule, mark the id used, create the order, empty the cart.

**Untrusted text:** no rule reads restaurant descriptions. MCP tools never return them, so neither Genie nor an outside assistant sees injected text. The HTTP API returns them as `untrusted_description`.

## MCP tools

Exactly the eight in the brief. All have input and output schemas.

| Tool | Input | Output |
|---|---|---|
| `search_restaurants` | `query?`, `cuisine?`, `veg_only?`, `max_price?`, `min_rating?`, `max_eta_minutes?`, `min_spice?`, `max_spice?`, `avoid_allergens?`, `sort?`, `limit?` | restaurants with matching safe dishes, count of matches hidden by each rule |
| `get_menu` | `restaurant_id` | all dishes with `allowed` and `blocked_reasons` |
| `add_to_cart` | `dish_id`, `quantity?` (default 1), `mode?` (`add` or `set`; `set` 0 removes), `replace_cart?`, `replace_dish_id?` (swap in one step), `avoid_allergens?` | cart |
| `view_cart` | none | cart |
| `preview_order` | `max_total?` | `confirmation_id`, expiry, items, total, address, ETA, warnings |
| `place_order` | `confirmation_id` | `status`: `placed` with order, or `needs_second_confirmation` with a new id |
| `track_order` | `order_id?` (default latest) | order with status history |
| `cancel_order` | `order_id` | order |

Failures return `isError: true` with JSON text `{"error":{"code","message","details"}}`.

Codes: `DIET_CONFLICT`, `ALLERGEN_CONFLICT`, `RESTAURANT_CLOSED`, `OUT_OF_DELIVERY_AREA`, `DIFFERENT_RESTAURANT`, `EMPTY_CART`, `OVER_LIMIT`, `CONFIRMATION_INVALID`, `CONFIRMATION_EXPIRED`, `CONFIRMATION_USED`, `CART_CHANGED`, `NOT_CANCELLABLE`, `NOT_FOUND`, `VALIDATION`.

## HTTP API

Auth is an httpOnly cookie or `Authorization: Bearer`. Errors: `{"error":{"code","message","details?"}}`.

| Route | Purpose |
|---|---|
| `POST /api/auth/signup` | `{email,password,name,profile}` → `{user,profile}` + cookie |
| `POST /api/auth/login`, `POST /api/auth/logout` | session |
| `GET /api/me`, `PUT /api/profile` | `{user,profile}` |
| `GET /api/meta` | cities (with default point), cuisines, allergens, diets |
| `POST /api/tokens`, `GET /api/tokens`, `DELETE /api/tokens/:id` | personal MCP tokens; raw value shown once |
| `POST /api/eval/token` | organisers' contract |
| `GET /api/restaurants`, `GET /api/restaurants/:id/menu` | same filters as the tools |
| `GET /api/usual` | `{usual: {restaurant, items, blocked, total, times} \| null}` |
| `GET /api/cart`, `POST /api/cart/items`, `DELETE /api/cart` | same arguments as `add_to_cart` |
| `POST /api/checkout/preview`, `POST /api/checkout/place` | same as the tools |
| `GET /api/orders`, `GET /api/orders/:id`, `POST /api/orders/:id/cancel` | orders |
| `GET /api/orders/:id/stream` | SSE, `event: order` with the order on each change |
| `POST /api/chat` | `{conversation_id?, message}` → SSE below |
| `GET /api/conversations/latest` | history for page reload |
| `GET /healthz` | health |

Profile shape: `{diet, allergens[], city, address, lat, lng, budget}`.

Cart shape: `{restaurant: {id,name,cuisine,is_open}|null, items: [{dish_id,name,veg_type,spice_level,allergens,unit_price,quantity,line_total}], total, item_count, eta_minutes, avoid_allergens, warnings: [{code,message}]}`.

Order shape: `{id, status, restaurant: {id,name}, items: [{dish_id,name,unit_price,quantity,line_total}], total, address, eta_minutes, placed_at, cancellable, history: [{status,at}]}`.

Other shapes:

- `GET /api/meta`: `{cities:[{name,lat,lng}], cuisines[], allergens[], diets[]}`
- Preview (`confirmation_id` is left out of chat events and conversations): `{confirmation_id, step: 1|2, expires_at, restaurant:{id,name}, items, total, address, eta_minutes, warnings:[{code,message}]}`
- `GET /api/conversations/latest`: `{conversation_id|null, messages:[{role, content, tools?:[{id,name,args,ok,summary,duration_ms}]}], preview|null}`
- `POST /api/tokens` `{name}`: `{id,name,token,created_at,expires_at}`. `GET /api/tokens`: `{tokens:[{id,name,created_at,expires_at,last_used_at?}]}`
- `GET /api/orders`: `{orders:[Order]}`, newest first. Single order and cart routes return the bare object.
- A cart edit over HTTP also clears the pending preview on the conversation.
- Every `/api` route returns 401 for a missing or expired session. A wrong password is also 401, with its own message.
- `/api/chat` failures before streaming use the normal JSON error and status (429 for limits).

`/api/chat` sends `data:` lines of JSON:

- `{type:"start",conversation_id}`
- `{type:"text",delta}`
- `{type:"tool_start",id,name,args}`
- `{type:"tool_end",id,name,ok,summary,duration_ms}` (`summary` is one plain sentence)
- `{type:"cart",cart}` after any cart change
- `{type:"preview",preview}` when a confirmation is waiting
- `{type:"order",order}` when placed or cancelled
- `{type:"done",usage:{input_tokens,output_tokens,cost_usd,tool_calls,latency_ms}}`
- `{type:"error",code,message}`

## Genie agent

1. Load the conversation and profile, mint a 10-minute agent token, connect to `/mcp`.
2. Run the model with the MCP tools, at most 10 steps.
3. **Confirmation gate, in code:** the model has no `place_order` tool and never sees a confirmation id. A preview is stored on the conversation as pending. When the next message is a clear yes (English or Hinglish), code calls `place_order` over MCP with the stored id and writes the reply itself, so confirming is instant and works even if the model is down. Any other message, or any cart change, clears the pending preview.
4. Above ₹2,000 the second id becomes the new pending confirmation, so a second separate "yes" is needed.

## Order memory

"Your usual" is worked out from the user's stored orders each time it is needed, so there is no extra profile to
keep or leak. It is the restaurant they ordered from most (at least twice, cancelled orders ignored) and the dishes in
at least half of those orders. Today's diet, allergies and opening status decide what is still offered. Asking for
"my usual" is handled in code: add, preview, then wait for a yes as always. The MCP tools stay exactly the eight in
the brief, so this memory belongs to Genie.

## Order simulator

Each order stores `next_transition_at`. One timer always waits for the earliest change of any order, and retries after a database error. It runs only while orders are active, so an idle app lets the Neon database sleep. Reads catch up missed transitions, so a restart loses nothing. `SIM_SPEED` scales the timings.

## Security

scrypt password hashes; random opaque tokens stored hashed; SameSite cookie plus Origin check on writes; Origin check on `/mcp`; rate limits on auth, eval tokens and chat; daily cap on LLM requests; parameterised SQL.

## Deployment

One Docker image on Render, with Postgres on Neon. Schema and seed run at start and are safe to repeat. Everything runs on free plans. Render's free service sleeps after 15 idle minutes and takes about a minute to wake; `/healthz` does not touch the database, so an outside uptime check can keep the app awake without using Neon's free hours.

## Trade-offs

| Choice | What we gain | What we give up |
|---|---|---|
| Confirmation gate in code, not the prompt | No wording can place an order without a yes | Unusual ways of saying yes are asked again |
| Any other message cancels a preview | Nobody pays for a cart they moved on from | One extra preview after a side question |
| Genie calls its own `/mcp` over HTTP | One tested path for every client | A few milliseconds per tool call |
| Descriptions left out of MCP results | Hidden instructions cannot reach any assistant | Assistants cannot quote a restaurant's own words |
| A stated limit stays a hard cap | "Under 300" is never quietly broken | "Make it two" may need the user to raise it |
| Replies checked sentence by sentence | A false "order placed" is never shown | Text appears in sentences, not letter by letter |
| One Node service | Simple to run, test and host for free | The simulator and rate limits assume one instance |
| Flash-Lite with a backup model | Free, and steadier when one model is busy | Plainer wording than a larger model |
| Straight-line ETA at 25 km/h | Predictable and easy to check | No traffic or real roads |

The reasons behind each choice are in [docs/decisions.md](docs/decisions.md).
