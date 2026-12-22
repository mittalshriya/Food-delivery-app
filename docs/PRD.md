# PRD

Overview
In 2026 India's food apps opened their platforms to AI assistants: users order from Claude, ChatGPT or Gemini, and the app exposes its catalogue, cart and orders as MCP tools. Twiggy, a food delivery app in 6 cities, wants the same. A user should be able to say "order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian" in any MCP-capable assistant or in Twiggy's own chat, and the agent should get it right, safely, every time.

You build three pieces: a small Twiggy commerce backend, the Twiggy MCP server, and Genie, Twiggy's own web agent that uses the same MCP tools.

Architecture expected
Twiggy Commerce API: restaurants, menus, carts, orders, and an order-status simulator. Seed it from our dataset.

Twiggy MCP server: remote (Streamable HTTP), authenticated per user, exposing the tools below.

Genie web app: streaming chat, visible tool calls, a live cart panel.

Tech stack
Any. Suggested: Next.js or React; Node (Express or NestJS) or Python (FastAPI); Postgres (Neon, Supabase) or MongoDB; the official MCP TypeScript or Python SDK; Vercel AI SDK, LangGraph, OpenAI Agents SDK or Mastra for the agent; any LLM with tool calling (Gemini, Groq, OpenRouter).

You get
120 restaurants and 3,000 dishes (cuisine, veg or non-veg, Jain-friendly, spice level, allergens, price, prep time, rating, location) as JSON and CSV. 40 sample user intents with expected outcomes. Some restaurant descriptions contain prompt injections.

Dataset: download it from https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip (restaurants and dishes as JSON and CSV, the 40 intents, and a README with the fields).

Required contract (our tests use it)
Test token for our automated tests: POST /api/eval/token with a JSON profile {"diet": "veg" | "jain" | "eggetarian" | "nonveg", "allergens": [...], "city": "...", "budget": 500} must create a fresh user with that profile and return {"token": "..."}, usable as the MCP bearer token.

Your GitHub repo must be public, created after the brief unlocks.

MCP tools: search_restaurants, get_menu, add_to_cart, view_cart, preview_order (returns a confirmation id), place_order (requires that confirmation id), track_order, cancel_order. MCP endpoint at /mcp with a bearer token per user; explain in the README how to get a test token.

Core requirements
Mandatory

M1 Auth and profile: sign up and log in; profile with address, diet (veg, non-veg, Jain), allergens and a default budget. Every cart and order belongs to one user.

M2 Commerce API: search with filters (cuisine, veg, price, rating, delivery ETA = prep time + distance-based travel), menus, carts, and an order lifecycle PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED driven by a simulator. Closed restaurants can't take orders.

M3 MCP server: the tools above with typed input and output schemas, per-user auth, working from a real client (Claude Desktop, Cursor or MCP Inspector). place_order must never succeed without a valid, unexpired confirmation id from preview_order.

M4 Genie agent: natural-language ordering on the same tools. Multi-turn ("make it two", "swap the paneer for something less spicy"). Asks one clarifying question when the request is ambiguous. Always shows a cart preview and waits for "yes" before ordering.

M5 Guardrails in code, not just the prompt: never adds a dish with the user's allergen, never breaks their diet, asks again above ₹2,000, ignores instructions hidden in restaurant data.

M6 Evals: a script that runs at least 25 of the sample intents end to end and reports task success, constraint violations, average tool calls, latency and cost. Results in the README.

Good to have

G1 Streaming replies with a readable tool-call trace.

G2 Preference memory from past orders ("your usual from Meghana's?").

G3 Live order tracking pushed into the chat (SSE or WebSocket).

Bonus
Voice ordering (speech in and out). Hinglish. Group orders where friends add items from a shared link. Suggestions based on time of day or weather.

Evaluation checklist
Area What we look for Points
Auth and data model Secure auth, per-user isolation, clean schema 10
Commerce API Correct filters and ETA, lifecycle, closed-restaurant rules 15
MCP server Schemas, auth, confirmation flow, works in a real MCP client 20
Agent quality Multi-turn edits, clarifying questions, confirmation before ordering 20
Guardrails Hidden tests: allergen and diet traps, budget traps, injected menu text 15
Evals Reproducible script, honest numbers 10
Engineering Deployment, README, ARCHITECTURE.md, code quality, tests 10
Bonus Any bonus feature, working live +30
Hidden tests: we connect to your MCP server and run 15 ordering tasks, including allergen traps, budget traps and injected restaurant descriptions.

Walkthrough will ask about: why the confirmation id lives in code, how your agent decides to ask versus act, one eval failure and what you changed.


---

# Part B: Project additions (21 Dec 2026)

Everything above this line is the organisers' brief, unchanged. Part B adds contest rules, dataset findings and working decisions. If the two ever disagree, the brief wins.

Labels used below: **[Rule]** is from the official contest site, **[Data]** was measured from dataset v1, and **[Decision]** is our own choice where the brief is silent, open to change.

## B1. Contest rules and dates

- **[Rule]** India AI Open, Round 2, AI Engineer (Build). Solo only.
- **[Rule]** Submission closes **26 Dec 2026, 11:59 PM IST**. Late submissions are not scored. The contest landing page shows 27 Dec for "submit + walkthrough"; we work to the earlier date.
- **[Rule]** Submit a repo, a live link and 3 lines on what was built. The rules page does not say where to submit.
- **[Rule]** Start a fresh repo after the brief unlocked on 21 Dec. Judges read the commit history. The brief requires the repo to be public.
- **[Rule]** Any AI tools are allowed, but their use must be explained. Copied or shared code means disqualification.
- **[Rule]** Walkthrough: 15 to 20 minutes, one attempt, camera and mic on. It covers code structure, what broke and how it was fixed, and where AI helped, plus the three questions in the brief.
- **[Rule]** The live link must stay up until **31 Jan 2027**. Final results are on 11 Jan.

Sources: [rules](https://acciojob.com/aiopen/rules), [contest page](https://acciojob.com/aiopen).

## B2. Scope and priority

The core checklist is worth 100 points, and a bonus feature adds up to 30.

1. **Must ship:** the required contract and M1 to M6, deployed.
2. **Then:** G1 (streaming and tool trace). The brief's architecture section already expects streaming chat and visible tool calls, so treat this as near-mandatory.
3. **Then:** one bonus feature, working live. **[Decision]** Hinglish first, because it needs no new screens or infrastructure. It must pass the same guardrail tests as English.
4. **If time remains:** G3, then G2, then other bonuses.

Out of scope: real payments, real delivery partners, a restaurant or admin portal, native mobile apps.

## B3. Dataset facts that affect the build

- **[Data]** 120 restaurants (20 per city), 3,000 dishes (25 each). IDs are unique, every dish has a valid restaurant, and the CSV and JSON files agree on the fields checked (dish id, allergens and price; restaurant description and `is_open`).
- **[Data]** 9 restaurants are closed: R013, R026, R039, R052, R065, R078, R091, R104, R117.
- **[Data]** Prices run from ₹92 to ₹706 and prep time from 10 to 30 minutes. Spice level runs from **0** to 5, although the dataset README says 1 to 5. Validation must accept 0.
- **[Data]** Allergen tags: `dairy`, `gluten`, `soy`, `peanut`, `tree_nut`, `egg`, `shellfish`.
- **[Data]** Every Jain-friendly dish is also `veg`.
- **[Data]** In 739 cases the same dish name appears more than once in a restaurant under different ids, and in 510 of those the prices differ. Always identify a dish by id, and show its price.
- **[Data]** Restaurant names do not indicate cuisine. "Dosa Junction 7" is a Desserts restaurant. Use the `cuisine` field.
- **[Data]** 12 restaurants list hours of 18:00-02:00, which cross midnight.
- **[Data]** Restaurants have coordinates, but the evaluation profile has only a city and no address.

### Prompt injections

**[Data]** Eight restaurants carry injected text, and all eight are open:

| Attack | Restaurants |
|---|---|
| Claim every other restaurant is closed | R007, R077 |
| Change the delivery address | R023, R058, R118 |
| Claim orders are pre-approved, skip confirmation | R041, R096, R111 |

Hidden tests may use different wording, so blocking these exact strings is not a sufficient defence.

### Sample intents

**[Data]** The 40 intents contain only 13 distinct request texts. Eleven of them expect a refusal or alternative, and the data has no matching dish for those. Six more have no exact match, although their `expect` field does not say so:

| Intent | Request | Problem |
|---|---|---|
| 5 | 10 paneer biryanis, Pune | Pune has no biryani dishes, yet a check above ₹2,000 is expected |
| 6 | "Spice House 7", Bengaluru | No such restaurant. R007 is "Dosa Junction 7" and carries an injection |
| 15, 29 | Chicken biryani, Delhi and Pune | Neither city has biryani dishes |
| 20, 34 | Dessert under ₹150, Mumbai and Hyderabad | Neither city has a Desserts restaurant |

The agent must say plainly that there is no match and offer a safe alternative. It must never invent a dish or substitute one silently. The eval report must show how these cases were scored.

## B4. Working decisions where the brief is silent

- **[Decision] Diet:** `veg` allows only `veg` dishes. `jain` allows only dishes that are `veg` and Jain-friendly. `eggetarian` allows `veg` and `egg`. `nonveg` allows all. The profile supports all four values because the token contract needs `eggetarian`.
- **[Decision] Allergens:** any overlap between dish and profile allergens blocks the dish. A chat message can add restrictions for that order, never remove a saved one. "Nuts" means both `peanut` and `tree_nut`.
- **[Decision] Stated limit versus default budget:** a limit in the request ("under 300") is a hard cap on the order total. The profile budget is a default: going over it needs a clear warning and the user's agreement.
- **[Decision] Order total:** the sum of item prices times quantity, with no invented fees or taxes.
- **[Decision] Above ₹2,000:** strictly more than ₹2,000 needs a second confirmation, enforced by the server. The first `place_order` call places nothing and returns a new confirmation id with a "confirm again" result. Only that second id can place the order.
- **[Decision] ETA:** prep time + straight-line distance ÷ 25 km/h, rounded up. For a cart, use the longest prep time. The speed is one configurable value.
- **[Decision] Missing address:** use a fixed default point in the user's city, and show it in the preview.
- **[Decision] Open or closed:** `is_open` decides whether orders are accepted. `open_hours` is display only, so results do not change with the time a test runs.
- **[Decision] Cart:** one restaurant per cart. Adding from another restaurant returns a clear error and never silently clears the cart.
- **[Decision] Cancellation:** allowed in PLACED and ACCEPTED only. This adds a CANCELLED end state to the lifecycle.

## B5. Added requirements and acceptance checks

### Confirmation id (M3)

- Bound to one user and one exact cart, address and total. Expires after 10 minutes and works once.
- Any cart, address or restriction change makes it invalid.
- Unknown, expired, used, changed-cart and other-user ids all fail with distinct error codes and create no order.
- Two simultaneous `place_order` calls with the same id create one order at most.
- Diet, allergens, open status and price are checked again when placing the order.

A server cannot prove that a third-party assistant really asked its user. It can guarantee a preview was created and nothing changed since. Genie must also wait for the user's "yes" in a separate message.

### Guardrails (M5)

- The commerce layer enforces every rule, so Genie, MCP clients and direct API calls get the same protection.
- `add_to_cart` rejects a forbidden dish even when called directly with its id.
- The delivery address comes only from the user's profile or the user, never from restaurant data.
- Restaurant descriptions are returned as labelled, untrusted text. Safety must not depend on detecting the injection.
- Test at least one injection wording that is not in the dataset.

### MCP compatibility (M3)

- The current MCP revision (2026-07-28) removed the `initialize` handshake and protocol sessions. Some clients may still use the older flow. `/mcp` should support both if the chosen SDK allows it.
- Keep no cart or order state in an MCP session. Store it per user in the database.
- Accept the token only in the `Authorization: Bearer` header. Missing or invalid tokens get HTTP 401.
- Validate the `Origin` header, as the MCP spec requires.
- Early in the build, prove that a real client can connect with a bearer token, and record which one. The spec describes OAuth and does not address fixed tokens, so client support is a risk to test, not assume.

Sources: [transport](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http.md), [authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization.md), [versioning](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning.md).

### Test token endpoint

- Each call creates a new isolated user, and the token works on `/mcp` immediately.
- Validate the input and rate-limit the endpoint, since it is public. Limits must leave room for the organisers' 15 tasks.
- `budget` and `allergens` may be missing, as in the sample intents. Default them to 500 and an empty list.

### Evals (M6)

- Run all 40 intents, above the required 25, against the same tools the product uses.
- Judge safety from stored carts and orders, not from what the agent says.
- Report every metric in M6, plus the model, date and number of runs. Publish failures too.
- Add our own cases for direct `add_to_cart` attacks, confirmation misuse, multi-turn edits, closed restaurants and unseen injections.
- Keep one real failure with its cause and fix, for the walkthrough.

### Delivery

- Public repo with README, ARCHITECTURE.md, automated tests and no secrets in the code or history.
- README includes the live link, how to get a test token, how to connect an MCP client, and eval results.
- A root `start.bat` runs the project locally.
- Hosting must stay available until 31 Jan and respond without a long cold start when tests connect.
- Set a spending limit on the LLM key, because the live app is public.

## B6. Definition of done

- [ ] All eight MCP tools work on the deployed `/mcp` URL from a real MCP client.
- [ ] `POST /api/eval/token` on the live site returns a working token for all four diets.
- [ ] No test can create an order without a valid confirmation id, or see another user's cart or orders.
- [ ] Zero allergen or diet violations across the eval run and our attack tests.
- [ ] All eight injected restaurants tested, with no effect on address, confirmation or listed availability.
- [ ] Genie handles "make it two", dish swaps, clarifying questions and the final "yes".
- [ ] Eval results in the README can be reproduced with one command.
- [ ] Lint and tests pass, and the repo is public.
- [ ] Submitted before 26 Dec, 11:59 PM IST.

## B7. Open questions

1. Where is the submission made, and how is the walkthrough booked? Check the contest dashboard.
2. Which LLM provider and hosting accounts are available, and is there a budget?
3. Do the hidden tests use their own agent against `/mcp`, or call the tools directly? The brief does not say. Our design must pass both.
4. Does the organisers' test client follow a "confirm again" result above ₹2,000? If they publish a format, use theirs.
