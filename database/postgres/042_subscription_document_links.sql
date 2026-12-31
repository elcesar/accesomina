-- A physical object can be deduplicated across requests only after a new,
-- authorized upload for each request; no preexisting ID implies authorization.
CREATE UNIQUE INDEX IF NOT EXISTS file_objects_tenant_id_unique ON file_objects (tenant_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS subscription_requests_tenant_id_unique ON subscription_requests (tenant_id,id);
CREATE TABLE IF NOT EXISTS subscription_document_links (
 tenant_id uuid NOT NULL,
 request_id uuid NOT NULL,
 file_id uuid NOT NULL,
 linked_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
 linked_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (tenant_id,request_id,file_id),
 FOREIGN KEY (tenant_id,request_id) REFERENCES subscription_requests(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY (tenant_id,file_id) REFERENCES file_objects(tenant_id,id) ON DELETE CASCADE
);
ALTER TABLE subscription_document_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscription_document_links FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS subscription_document_links_tenant ON subscription_document_links;
CREATE POLICY subscription_document_links_tenant ON subscription_document_links
 USING (tenant_id::text = current_setting('app.current_tenant_id',true))
 WITH CHECK (tenant_id::text = current_setting('app.current_tenant_id',true));
