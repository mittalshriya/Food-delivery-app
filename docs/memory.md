# Build log

## 2026-12-21

Updated PRD.md: kept the organisers' brief unchanged and added Part B with contest rules, dataset findings, working decisions, acceptance checks and open questions. No application code yet.

Later the same day: built the commerce API, MCP server, Genie agent, web app, eval runner, launcher and deployment files. Checked with automated tests, real Postgres, MCP Inspector and a browser journey using a scripted model. Real Gemini evals and deployment are still to do.

Published on GitHub as TwiggyGenie with a new README, screenshots and flowchart; documents moved to `docs/`. Real Gemini evals: 55 of 56. The live site still needs its database and model key.

Live on Render with Neon. Live testing found and fixed stuck order statuses, silent model calls and confirmations blocked by the free limit. Added test logins, a user guide, feature status, an AI usage log and trade-offs to match the contest dashboard. Next: usual-order memory (G2), walkthrough practice.

## 2026-12-22

Added "your usual" order memory and one-step dish swaps. Full eval run: 54 of 56, all 40 sample intents, no safety violations; the swap failure it found is fixed.
