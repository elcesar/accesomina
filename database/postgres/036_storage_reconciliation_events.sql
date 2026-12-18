-- #521 / #205: append-only classification and review decisions for individual
-- observations. No mutation of 035 and no authorisation for physical deletion.
-- The compound FK makes it impossible to attach an event to another tenant's
-- observation even if a privileged writer supplies arbitrary identifiers.
CREATE UNIQUE INDEX IF NOT EXISTS uq_storage_reconciliation_observation_owner
 ON storage_reconciliation_observations
 (run_id, tenant_id, storage_provider, storage_namespace, storage_key, observation_type);

CREATE TABLE IF NOT EXISTS storage_reconciliation_events (
 id UUID PRIMARY KEY,
 tenant_id UUID NOT NULL,
 run_id UUID NOT NULL,
 storage_provider TEXT NOT NULL,
 storage_namespace TEXT NOT NULL,
 storage_key TEXT NOT NULL,
 observation_type TEXT NOT NULL,
 event_type TEXT NOT NULL CHECK(event_type IN ('classification','decision')),
 classification TEXT CHECK(classification IN ('shared','known_reference','unverified')),
 decision TEXT CHECK(decision IN ('retain','review_required')),
 evidence_code TEXT NOT NULL CHECK(evidence_code IN (
  'GLOBAL_REFERENCE_PRESENT','REGISTERED_REFERENCE_OBSERVED',
  'REFERENCE_COVERAGE_INCOMPLETE','MANUAL_RETENTION','INSUFFICIENT_EVIDENCE'
 )),
 actor_id UUID NOT NULL,
 reason TEXT NOT NULL CHECK(length(reason) BETWEEN 8 AND 1000),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CONSTRAINT storage_reconciliation_event_shape CHECK (
  (event_type='classification' AND classification IS NOT NULL AND decision IS NULL
    AND evidence_code IN ('GLOBAL_REFERENCE_PRESENT','REGISTERED_REFERENCE_OBSERVED','REFERENCE_COVERAGE_INCOMPLETE'))
  OR
  (event_type='decision' AND decision IS NOT NULL AND classification IS NULL
    AND evidence_code IN ('MANUAL_RETENTION','INSUFFICIENT_EVIDENCE'))
 ),
 CONSTRAINT fk_reconciliation_observation_owner FOREIGN KEY
  (run_id, tenant_id, storage_provider, storage_namespace, storage_key, observation_type)
 REFERENCES storage_reconciliation_observations
  (run_id, tenant_id, storage_provider, storage_namespace, storage_key, observation_type)
 ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_storage_reconciliation_event_history
 ON storage_reconciliation_events (tenant_id,run_id,created_at,id);
ALTER TABLE storage_reconciliation_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage_reconciliation_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS reconciliation_event_tenant ON storage_reconciliation_events;
CREATE POLICY reconciliation_event_tenant ON storage_reconciliation_events
 USING (tenant_id::text = current_setting('app.current_tenant_id',true))
 WITH CHECK (tenant_id::text = current_setting('app.current_tenant_id',true));

DROP TRIGGER IF EXISTS trg_immutable_storage_reconciliation_events ON storage_reconciliation_events;
CREATE TRIGGER trg_immutable_storage_reconciliation_events
 BEFORE UPDATE OR DELETE ON storage_reconciliation_events
 FOR EACH ROW EXECUTE FUNCTION prevent_storage_reconciliation_mutation();
-- No automatic resolution, no status change and no physical storage API.
