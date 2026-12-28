-- #521 / stage 4D: detect changes in the five legacy S3 reference tables.
-- This is diagnostic-only and does NOT authorize erasure. The provider of
-- legacy s3_key columns is treated conservatively as 's3' in all cases.
-- Do not mutate old reconciliation evidence or generate physical S3 commands.
CREATE OR REPLACE FUNCTION track_legacy_s3_reference_generation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.s3_key IS NOT NULL AND NEW.s3_key <> '' THEN
      PERFORM bump_storage_object_generation(NEW.tenant_id,'s3',NEW.s3_key);
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.s3_key IS NOT NULL AND OLD.s3_key <> '' THEN
      PERFORM bump_storage_object_generation(OLD.tenant_id,'s3',OLD.s3_key);
    END IF;
    RETURN OLD;
  END IF;
  -- Changing tenant or storage key invalidates BOTH old and new references.
  -- Non-reference metadata edits do not increment the generation.
  IF (OLD.tenant_id,OLD.s3_key) IS DISTINCT FROM (NEW.tenant_id,NEW.s3_key) THEN
    IF OLD.s3_key IS NOT NULL AND OLD.s3_key <> '' THEN
      PERFORM bump_storage_object_generation(OLD.tenant_id,'s3',OLD.s3_key);
    END IF;
    IF NEW.s3_key IS NOT NULL AND NEW.s3_key <> '' THEN
      PERFORM bump_storage_object_generation(NEW.tenant_id,'s3',NEW.s3_key);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_worker_documents_s3_generation ON worker_documents;
CREATE TRIGGER trg_worker_documents_s3_generation
AFTER INSERT OR UPDATE OF tenant_id,s3_key OR DELETE ON worker_documents
FOR EACH ROW EXECUTE FUNCTION track_legacy_s3_reference_generation();

DROP TRIGGER IF EXISTS trg_occupational_exams_s3_generation ON occupational_exams;
CREATE TRIGGER trg_occupational_exams_s3_generation
AFTER INSERT OR UPDATE OF tenant_id,s3_key OR DELETE ON occupational_exams
FOR EACH ROW EXECUTE FUNCTION track_legacy_s3_reference_generation();

DROP TRIGGER IF EXISTS trg_courses_s3_generation ON courses;
CREATE TRIGGER trg_courses_s3_generation
AFTER INSERT OR UPDATE OF tenant_id,s3_key OR DELETE ON courses
FOR EACH ROW EXECUTE FUNCTION track_legacy_s3_reference_generation();

DROP TRIGGER IF EXISTS trg_worker_items_s3_generation ON worker_items;
CREATE TRIGGER trg_worker_items_s3_generation
AFTER INSERT OR UPDATE OF tenant_id,s3_key OR DELETE ON worker_items
FOR EACH ROW EXECUTE FUNCTION track_legacy_s3_reference_generation();

DROP TRIGGER IF EXISTS trg_digital_signatures_s3_generation ON digital_signatures;
CREATE TRIGGER trg_digital_signatures_s3_generation
AFTER INSERT OR UPDATE OF tenant_id,s3_key OR DELETE ON digital_signatures
FOR EACH ROW EXECUTE FUNCTION track_legacy_s3_reference_generation();

-- Important limitation: generations remain tenant-scoped; references added
-- by other tenants are NOT reflected in this tenant's counter. Cross-tenant
-- changes require separate global fencing and verification before erasure.
