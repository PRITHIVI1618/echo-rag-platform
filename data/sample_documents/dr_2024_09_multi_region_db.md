# Decision Record DR-2024-09: Rejecting Global Multi-Region Active-Active Database

Date: 2024-06-10
Department: Infrastructure & Reliability
Author: David Chen

## Context
During Q2 2024 planning, the Enterprise Sales team requested sub-50ms write latency for European and APAC tenants using a global multi-region active-active PostgreSQL deployment.

## Decision
Rejected multi-region active-active writes for core transactional tables. Adopted single-region primary with regional read replicas and edge caching instead.

## Rationale
- Conflict resolution for concurrent inventory and billing updates introduced unacceptable data-consistency risk.
- Estimated operational complexity exceeded current SRE staffing (estimated 2.5 additional full-time engineers).
- Benchmark tests showed read replicas satisfied 94% of user latency complaints without write-conflict hazards.

## Follow-up Status
Revisit only after regional sharding by tenant ID is implemented. Outcome of regional read-replica rollout is not yet documented in this record.
