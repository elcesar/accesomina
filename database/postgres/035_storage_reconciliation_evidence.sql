-- #521: immutable, tenant-scoped evidence of reconciliation review.
-- No FK to tenants: review records survive a later authorized tenant erasure.
-- A run never certifies storage completeness and never authorizes deletion.
CREATE TABLE IF NOT EXISTS storage_reconciliation_runs (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  requested_by UUID NOT NULL,
  scan_scope TEXT NOT NULL CHECK (scan_scope IN ('intent_review', 'external_inventory_review')),
  status TEXT NOT NULL DEFAULT 'review_required' CHECK (status = 'review_required'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_storage_reconciliation_runs_tenant
  ON storage_reconciliation_runs (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS storage_reconciliation_observations (
  run_id UUID NOT NULL REFERENCES storage_reconciliation_runs(id) ON DELETE RESTRICT,
  tenant_id UUID NOT NULL,
  storage_provider TEXT NOT NULL CHECK (storage_provider IN ('s3','local')),
  storage_namespace TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  observation_type TEXT NOT NULL CHECK (observation_type IN (
    'pending_upload_intent', 'external_object_unattributed', 'registered_file_observed'
  )),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, storage_provider, storage_namespace, storage_key, observation_type)
);
CREATE INDEX IF NOT EXISTS idx_storage_reconciliation_observations_tenant
  ON storage_reconciliation_observations (tenant_id,run_id);

ALTER TABLE storage_reconciliation_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage_reconciliation_runs FORCE ROW LEVEL SECURITY;
ALTER TABLE storage_reconciliation_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage_reconciliation_observations FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS storage_reconciliation_runs_tenant ON storage_reconciliation_runs;
CREATE POLICY storage_reconciliation_runs_tenant ON storage_reconciliation_runs
  FOR ALL USING (tenant_id::text=current_setting('app.current_tenant_id',true))
  WITH CHECK (tenant_id::text=current_setting('app.current_tenant_id',true));

DROP POLICY IF EXISTS storage_reconciliation_observations_tenant ON storage_reconciliation_observations;
CREATE POLICY storage_reconciliation_observations_tenant ON storage_reconciliation_observations
  FOR ALL USING (tenant_id::text=current_setting('app.current_tenant_id',true))
  WITH CHECK (tenant_id::text=current_setting('app.current_tenant_id',true));

-- No UPDATE / DELETE privileges should be granted to operational review roles.
-- This table does not implement any physical deletion or automated clearance.

-- Review evidence is append-only even for a table owner; retention and
-- controlled purging require a separately reviewed future migration.
CREATE OR REPLACE FUNCTION prevent_storage_reconciliation_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'storage reconciliation evidence is append-only';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_immutable_storage_reconciliation_runs ON storage_reconciliation_runs;
CREATE TRIGGER trg_immutable_storage_reconciliation_runs
  BEFORE UPDATE OR DELETE ON storage_reconciliation_runs
  FOR EACH ROW EXECUTE FUNCTION prevent_storage_reconciliation_mutation();
DROP TRIGGER IF EXISTS trg_immutable_storage_reconciliation_observations ON storage_reconciliation_observations;
CREATE TRIGGER trg_immutable_storage_reconciliation_observations
  BEFORE UPDATE OR DELETE ON storage_reconciliation_observations
  FOR EACH ROW EXECUTE FUNCTION prevent_storage_reconciliation_mutation();
