# Phases: Twiggy Genie

Target: everything below built and verified in one 24-hour run. Contest deadline: Sunday 27 Dec 2026, 11:59 PM IST (from the contest dashboard).

Phases run in order, except 1 and 4, which run in parallel. If time gets short, cut from the bottom of the "Cut line" list, never from guardrails or tests.

## Phase 0: Plan
- [x] PRD additions, architecture, API contract, design direction, repo on a feature branch

## Phase 1: Commerce API and guardrails (M1, M2, M5)
- [x] Database, seed, auth, profiles, eval token
- [x] Search, menu, cart, checkout, orders, simulator

Done when: tests prove diet, allergen, closed-restaurant, isolation and confirmation rules, including simultaneous place calls.

## Phase 2: MCP server (M3)
- [x] Eight tools on `/mcp` with typed schemas and bearer auth

Done when: a real MCP client completes an order, and both new and older protocol clients connect.

Verified with MCP Inspector 1.0.9 and 2.0.0. Claude Desktop and Cursor not tried.

## Phase 3: Genie agent (M4, G1, Hinglish)
- [x] Streaming loop over MCP, confirmation gate, conversation memory (tested with a scripted model)
- [x] Same checks with real Gemini

Done when: scripted-model tests prove no order without a separate "yes".

## Phase 4: Web app (M1, M4, G1, G3)
- [x] Screens: sign-up, profile, chat, tool trace, live cart, live order tracking, token page
- [x] Full journey against the real backend with a scripted model
- [ ] Full journey with real Gemini

Done when: the full journey works in a browser on desktop and mobile.

## Phase 5: Evals (M6)
- [x] Eval runner and scorers, unit-tested with fake transcripts
- [x] 40 sample intents plus our attack and Hinglish cases, results in README

Needs: a Gemini key in `.env`.

## Phase 6: Delivery
- [x] README, `start.bat` (run on a clean copy), Dockerfile, Render config
- [x] Docker image builds on Render
- [x] Deploy, then repeat contract tests against the live URL

Needs: Render and Neon sign-in, and permission to push to a public GitHub repo.

## Cut line
Keep in this order: M1 to M6, G1, Hinglish, G3. G2 (order memory) only if all of the above is verified.

## Phase 7: Order memory (G2)
- [x] "Your usual" from past orders, safe against changed diets and allergies
