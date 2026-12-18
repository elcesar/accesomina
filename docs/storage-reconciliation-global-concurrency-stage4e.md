# NEXO KLAR #521 — Stage 4E: global generation fence + concurrent PostgreSQL QA

## What is implemented
- Migration 040 creates an internal monotonic ledger keyed by `(provider,key)` that is deliberately **namespace-agnostic**: legacy `s3_key` sources don't record buckets. Over-invalidation is acceptable; under-invalidation is not.
- The 037 `bump_storage_object_generation` function is upgraded to increment the global and tenant-local generations **in one transaction**, under the pre-existing advisory lock identity. It is invoked by both 037 (file objects/intents) and 039 (five legacy document tables).
- A scoped `SECURITY DEFINER` accessor reads only a key for which the active tenant has an existing reconciliation observation; no listing or direct table read is added to the tenant API.
- New observations persist `observed_global_generation` immutably. New reconciliation decisions reject cross-tenant changes with `409 RECONCILIATION_GLOBAL_EVIDENCE_STALE` before recording a new event.
- Existing pre-040 snapshots keep a **NULL** global version: no fabricated historic assurance. All decisions remain `diagnosticOnly` and `canDelete:false`.

## Concurrent QA
- PGlite: tenant B changes the same key after tenant A observes it, verifying tenant-local A counter stays unchanged while global counter advances; decision engine rejects stale evidence without creating an audit event.
- Real PostgreSQL: two independent connections on **local disposable** `nexo_erasure_qa`. Concurrent writer must wait on advisory key lock; timeout aborts the write; retry after unlock commits; global fence invalidates A's observation. A rolled-back write cannot change the global generation.
- CI runs the PG test only when `NEXO_DISPOSABLE_GLOBAL_FENCE_QA=1` and URL hostname and database name match an explicit local QA allowlist. No AWS calls or production writes.

## Deployment and safety limitations
- Global counters begin **at 040 installation** and are not historical inventory proof. They cover only instrumented PostgreSQL mutation sources (file objects, upload intents, five `s3_key` tables). Other legacy/external writers and direct S3 changes may bypass the ledger.
- This is not a global lock on S3. The 4C HEAD probe is a point-in-time check and cannot fence changes after a decision. For destructive workflows, require stronger S3 version/conditional controls, verified complete writer coverage, independent ownership checks, and explicit safety review.
- Advisory lock order can still deadlock for transactions mutating multiple unrelated keys in inconsistent order; 4E QA tests the single-key protocol, not every possible multi-key transaction. Fail closed, don't infer absence on deadlock/timeout.
- Confirm the runtime DB role can invoke scoped SECURITY DEFINER functions but cannot enumerate `storage_global_object_generations`, and inspect query plans/migration timings before merging.
- 4E does **not** remove `423 TENANT_ERASURE_SAFETY_HOLD`, add physical delete endpoints, or finalize #205. Keep #521/#535 under review until actual security acceptance.
