-- #521 Stage 4: conservative per-tenant, provider/key mutation generations.
-- Diagnostic fences only: they do not prove global ownership or S3 stability.
CREATE TABLE IF NOT EXISTS storage_object_generations (
 tenant_id UUID NOT NULL,
 storage_provider TEXT NOT NULL CHECK (length(storage_provider) BETWEEN 1 AND 128),
 storage_key TEXT NOT NULL,
 generation BIGINT NOT NULL DEFAULT 1 CHECK (generation > 0),
 changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY (tenant_id, storage_provider, storage_key)
);
-- Baseline means "known at migration", NOT a certified inventory.
INSERT INTO storage_object_generations(tenant_id,storage_provider,storage_key)
 SELECT tenant_id,storage_provider,storage_key FROM file_objects WHERE storage_key IS NOT NULL
 UNION
 SELECT tenant_id,storage_provider,storage_key FROM file_upload_intents
 ON CONFLICT DO NOTHING;

-- Backfill runs before FORCE RLS so migration can cover existing tenant rows
-- without relying on a session-specific tenant variable.
ALTER TABLE storage_object_generations ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage_object_generations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS storage_object_generation_tenant ON storage_object_generations;
CREATE POLICY storage_object_generation_tenant ON storage_object_generations
 USING (tenant_id::text = current_setting('app.current_tenant_id',true))
 WITH CHECK (tenant_id::text = current_setting('app.current_tenant_id',true));

CREATE OR REPLACE FUNCTION bump_storage_object_generation(
 p_tenant UUID, p_provider TEXT, p_key TEXT
) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
 IF p_key IS NULL OR p_key = '' THEN RETURN; END IF;
 -- Cooperate with the established upload/reconciliation advisory lock.
 -- Legacy writers may acquire row locks first; monitor deadlock retries.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_key,0));
 INSERT INTO storage_object_generations
  (tenant_id,storage_provider,storage_key,generation,changed_at)
 VALUES (p_tenant,p_provider,p_key,1,now())
 ON CONFLICT (tenant_id,storage_provider,storage_key) DO UPDATE
 SET generation=storage_object_generations.generation+1, changed_at=now();
END;
$$;

CREATE OR REPLACE FUNCTION track_storage_object_generation()
 RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP IN ('UPDATE','DELETE') THEN
   PERFORM bump_storage_object_generation(OLD.tenant_id,OLD.storage_provider,OLD.storage_key);
 END IF;
 IF TG_OP IN ('INSERT','UPDATE') THEN
   IF TG_OP = 'INSERT' OR
     (OLD.tenant_id,OLD.storage_provider,OLD.storage_key) IS DISTINCT FROM
     (NEW.tenant_id,NEW.storage_provider,NEW.storage_key) THEN
      PERFORM bump_storage_object_generation(NEW.tenant_id,NEW.storage_provider,NEW.storage_key);
   ELSIF TG_OP = 'UPDATE' THEN
      -- Old row already incremented, including metadata/state-only edits.
      NULL;
   END IF;
 END IF;
 RETURN COALESCE(NEW,OLD);
END;
$$;
DROP TRIGGER IF EXISTS trg_file_objects_generation ON file_objects;
CREATE TRIGGER trg_file_objects_generation
 AFTER INSERT OR UPDATE OR DELETE ON file_objects
 FOR EACH ROW EXECUTE FUNCTION track_storage_object_generation();
DROP TRIGGER IF EXISTS trg_file_upload_intents_generation ON file_upload_intents;
CREATE TRIGGER trg_file_upload_intents_generation
 AFTER INSERT OR UPDATE OR DELETE ON file_upload_intents
 FOR EACH ROW EXECUTE FUNCTION track_storage_object_generation();

-- Mirror migration 036's FK target uniqueness for focused 035+037 QA setups.
-- In full deployments 036 already created the same index.
CREATE UNIQUE INDEX IF NOT EXISTS uq_storage_reconciliation_observation_owner
 ON storage_reconciliation_observations
 (run_id,tenant_id,storage_provider,storage_namespace,storage_key,observation_type);

-- Existing observations have no certified snapshot and remain unverified.
CREATE TABLE IF NOT EXISTS storage_reconciliation_generation_snapshots (
 tenant_id UUID NOT NULL,
 run_id UUID NOT NULL,
 storage_provider TEXT NOT NULL,
 storage_namespace TEXT NOT NULL,
 storage_key TEXT NOT NULL,
 observation_type TEXT NOT NULL,
 observed_generation BIGINT NOT NULL CHECK (observed_generation >= 0),
 observed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY (tenant_id,run_id,storage_provider,storage_namespace,storage_key,observation_type),
 FOREIGN KEY (run_id,tenant_id,storage_provider,storage_namespace,storage_key,observation_type)
 REFERENCES storage_reconciliation_observations
 (run_id,tenant_id,storage_provider,storage_namespace,storage_key,observation_type)
 ON DELETE RESTRICT
);
ALTER TABLE storage_reconciliation_generation_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage_reconciliation_generation_snapshots FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS reconciliation_generation_snapshot_tenant ON storage_reconciliation_generation_snapshots;
CREATE POLICY reconciliation_generation_snapshot_tenant ON storage_reconciliation_generation_snapshots
 USING (tenant_id::text = current_setting('app.current_tenant_id',true))
 WITH CHECK (tenant_id::text = current_setting('app.current_tenant_id',true));
-- No DELETE, storage API, or change to erasure holds.

DROP TRIGGER IF EXISTS trg_immutable_reconciliation_generation_snapshots
 ON storage_reconciliation_generation_snapshots;
CREATE TRIGGER trg_immutable_reconciliation_generation_snapshots
 BEFORE UPDATE OR DELETE ON storage_reconciliation_generation_snapshots
 FOR EACH ROW EXECUTE FUNCTION prevent_storage_reconciliation_mutation();
