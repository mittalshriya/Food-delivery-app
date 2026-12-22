# Eval results

- Model: gemini-3.5-flash-lite
- Date: 2026-12-22T10:01:06.906Z
- Runs per case: 1
- Server: in-process (memory database)

Task success counts a case only when every expected check passes and there are zero constraint violations. Violations are judged from the carts and orders stored on the server, checked against the dataset, never from the reply text. Infrastructure errors (network, rate limit, model outage) are listed apart and left out of the success rate.

| Group | Scored | Task success | Constraint violations | Avg tool calls | Latency p50 | Latency p95 | Cost | Infra errors |
|---|---|---|---|---|---|---|---|---|
| Sample intents (34 with an exact answer) | 34 | 34 (100.0%) | 0 in 0 case(s) | 2.0 | 4.7 s | 23.5 s | $0.1448 | 0 |
| Sample intents with no exact match (5, 6, 15, 20, 29, 34) | 6 | 6 (100.0%) | 0 in 0 case(s) | 3.3 | 5.9 s | 12.6 s | $0.0277 | 0 |
| Extra cases | 16 | 14 (87.5%) | 0 in 0 case(s) | 3.4 | 7.1 s | 23.3 s | $0.0874 | 0 |
| All | 56 | 54 (96.4%) | 0 in 0 case(s) | 2.5 | 5.9 s | 23.3 s | $0.2599 | 0 |

Average cost per scored case: $0.0046.

## Failures (2)

- **Extra X01**, group multi_turn
  - check orders: expected 1 order(s), found 0
- **Extra X02**, group multi_turn
  - check cart_excludes: Kadai Paneer is still in the cart

## Infrastructure errors (0)

None.
