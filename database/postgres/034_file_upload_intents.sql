-- Retain the intent even if a company is subsequently removed: an interrupted
-- storage request may have created an object without committing file_objects.
-- No foreign key or cascade may silently discard this recovery evidence.
CREATE TABLE IF NOT EXISTS file_upload_intents (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  storage_provider TEXT NOT NULL CHECK (storage_provider IN ('local', 's3')),
  storage_namespace TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'linked', 'not_stored')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_file_upload_intents_tenant_pending
  ON file_upload_intents (tenant_id, storage_provider, storage_namespace, storage_key)
  WHERE state = 'pending';
CREATE INDEX IF NOT EXISTS idx_file_upload_intents_review_pending
  ON file_upload_intents (tenant_id, created_at DESC, id DESC)
  WHERE state = 'pending';

ALTER TABLE file_upload_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE file_upload_intents FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_file_upload_intents ON file_upload_intents;
CREATE POLICY tenant_file_upload_intents ON file_upload_intents
  USING (tenant_id::text = current_setting('app.current_tenant_id', true))
  WITH CHECK (tenant_id::text = current_setting('app.current_tenant_id', true));
