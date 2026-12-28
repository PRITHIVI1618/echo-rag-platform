# Proposal: Project Horizon — Event-Driven Billing Modernization

Date: 2026-01-15
Department: Revenue Systems
Author: Marcus Vance

## Overview
Project Horizon proposes replacing our synchronous checkout gateway with an event-driven Kafka payment pipeline in Q2 2026 to improve checkout throughput during seasonal traffic spikes.

## Proposed Architecture
- Checkout API publishes `PaymentRequested` events to Kafka.
- Settlement worker consumes events and writes to the ledger.
- Retries occur automatically on transient downstream errors using exponential backoff.

## Known Risks & Open Questions
The proposal mentions that async processing is faster and lowers API tail latency, claiming "our previous billing gateway experiments showed zero reconciliation risk." However, the proposal does not reference Project Atlas (2024) or specify an idempotency-key enforcement mechanism.
