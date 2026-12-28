# Project Atlas — Async Payment Migration Post-Mortem

Date: 2024-03-18
Department: Platform Engineering
Author: Priya Nair

## Executive Summary
Project Atlas attempted to migrate the synchronous billing checkout pipeline to a fully asynchronous Kafka-based event bus between September 2023 and February 2024. The migration was halted and rolled back on 2024-02-27 after repeated duplicate-charge incidents and reconciliation drift exceeding \$142,000 in unverified ledger entries.

## Contributing Factors
1. Missing idempotency keys on downstream settlement consumers caused retried messages to double-charge customers during broker rebalances.
2. Dual-write rollout lacked a shadow-mode comparison phase, so schema drift between v1 and v2 events went unnoticed for 11 days.
3. Dead-letter queue (DLQ) alerts were routed only to a low-priority Slack channel with no on-call escalation policy.

## Incident Timeline
| Date | Event | Impact |
| --- | --- | --- |
| 2023-09-12 | Architecture proposal approved | Initial rollout greenlit |
| 2024-01-19 | First broker rebalance event | 47 duplicate charges |
| 2024-02-14 | Second rebalance during peak load | 312 duplicate charges |
| 2024-02-27 | Project Atlas rolled back | Returned to synchronous gateway |

## Lessons Learned
- Never migrate financial settlement flows to async messaging without end-to-end idempotency keys stored atomically with ledger writes.
- Require at least 30 days of shadow-mode reconciliation before cutover.
- Route DLQ backlog alerts directly to PagerDuty for payment-critical queues.
