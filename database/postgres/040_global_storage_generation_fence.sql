-- Stage 4E: global mutation fencing for identical provider/key across tenants.
-- Deliberately namespace-agnostic: over-invalidates instead of missing a shared
-- legacy key whose original bucket is not persisted. This is NOT a global
-- ownership certificate, S3 lock, deletion permit, or complete inventory.
CREATE TABLE IF NOT EXISTS storage_global_object_generations (
 storage_provider TEXT NOT NULL,
 storage_key TEXT NOT NULL,
 generation BIGINT NOT NULL CHECK(generation > 0),
 changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(storage_provider,storage_key)
);
REVOKE ALL ON storage_global_object_generations FROM PUBLIC;

-- The global ledger cannot be directly enumerated by the tenant API role.
-- SECURITY DEFINER routines have an explicit safe search_path and an
-- object-scoped entrypoint; the caller never supplies a dynamic SQL fragment.
CREATE OR REPLACE FUNCTION bump_global_storage_generation(
 p_provider TEXT,p_key TEXT
) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
BEGIN
 IF p_key IS NULL OR p_key='' THEN RETURN; END IF;
 -- Already held by bump_storage_object_generation, but also safe if called alone.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_key,0));
 INSERT INTO storage_global_object_generations
  (storage_provider,storage_key,generation)
 VALUES(p_provider,p_key,1)
 ON CONFLICT(storage_provider,storage_key) DO UPDATE
 SET generation=storage_global_object_generations.generation+1,
     changed_at=now();
END;
$$;

-- Scoped diagnostic read. A tenant needs an existing observation of this key.
-- Do not grant direct SELECT on the global ledger to tenant roles.
CREATE OR REPLACE FUNCTION observed_global_storage_generation(
 p_tenant UUID,p_provider TEXT,p_key TEXT
) RETURNS BIGINT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE v BIGINT;
BEGIN
 IF p_tenant::text IS DISTINCT FROM current_setting('app.current_tenant_id',true)
   OR NOT EXISTS (
     SELECT 1 FROM storage_reconciliation_observations
     WHERE tenant_id=p_tenant AND storage_provider=p_provider
       AND storage_key=p_key
   ) THEN
   RAISE EXCEPTION 'RECONCILIATION_OBSERVATION_SCOPE_REQUIRED'
     USING ERRCODE='42501';
 END IF;
 SELECT generation INTO v FROM storage_global_object_generations
 WHERE storage_provider=p_provider AND storage_key=p_key;
 RETURN COALESCE(v,0);
END;
$$;

-- Route all mutation sources instrumented in 037 and 039 through this function.
-- Global and tenant-local counters change in the SAME transaction.
CREATE OR REPLACE FUNCTION bump_storage_object_generation(
 p_tenant UUID, p_provider TEXT, p_key TEXT
) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
 IF p_key IS NULL OR p_key = '' THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_key,0));
 PERFORM bump_global_storage_generation(p_provider,p_key);
 INSERT INTO storage_object_generations
  (tenant_id,storage_provider,storage_key,generation,changed_at)
 VALUES (p_tenant,p_provider,p_key,1,now())
 ON CONFLICT (tenant_id,storage_provider,storage_key) DO UPDATE
 SET generation=storage_object_generations.generation+1, changed_at=now();
END;
$$;

-- NULL is intentional: historic observations have no global fence and can
-- never be retroactively presented as globally verified.
ALTER TABLE storage_reconciliation_generation_snapshots
 ADD COLUMN IF NOT EXISTS observed_global_generation BIGINT
   CHECK (observed_global_generation >= 0);

-- No automatic deletion, certification, new HTTP route or erasure unpause.
