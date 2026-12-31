-- #521 Stage 4C: physical S3 identity is an immutable property of the
-- evidence snapshot; no S3 deletion authority is introduced.
ALTER TABLE storage_reconciliation_generation_snapshots
 ADD COLUMN IF NOT EXISTS s3_identity_status TEXT NOT NULL DEFAULT 'unverified'
   CHECK (s3_identity_status IN ('unverified','versioned','unversioned')),
 ADD COLUMN IF NOT EXISTS s3_version_id TEXT,
 ADD COLUMN IF NOT EXISTS s3_etag TEXT,
 ADD COLUMN IF NOT EXISTS s3_content_length BIGINT,
 ADD COLUMN IF NOT EXISTS s3_last_modified TIMESTAMPTZ,
 ADD COLUMN IF NOT EXISTS s3_checked_at TIMESTAMPTZ,
 ADD CONSTRAINT reconciliation_s3_identity_shape CHECK (
   (s3_identity_status='unverified' AND s3_version_id IS NULL AND s3_etag IS NULL
     AND s3_content_length IS NULL AND s3_last_modified IS NULL AND s3_checked_at IS NULL)
   OR
   (s3_identity_status='versioned' AND s3_version_id IS NOT NULL AND
     s3_etag IS NOT NULL AND s3_content_length >= 0 AND s3_checked_at IS NOT NULL)
   OR
   (s3_identity_status='unversioned' AND s3_version_id IS NULL AND
     s3_etag IS NOT NULL AND s3_content_length >= 0 AND s3_checked_at IS NOT NULL)
 );
-- Historic snapshots default unverified; never backfill fabricated S3 state.
