-- No backfill: an existing value may have been silently defaulted by old UI.
CREATE TABLE IF NOT EXISTS tenant_operational_zone_confirmation (
  tenant_id UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  zone TEXT NOT NULL,
  confirmed_by UUID REFERENCES app_users(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE tenant_operational_zone_confirmation ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_operational_zone_confirmation FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_operational_zone_confirmation_policy ON tenant_operational_zone_confirmation
  USING (tenant_id::text=current_setting('app.current_tenant_id',true))
  WITH CHECK (tenant_id::text=current_setting('app.current_tenant_id',true));
