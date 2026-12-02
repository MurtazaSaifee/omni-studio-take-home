-- Tenant isolation as a database boundary, not an application filter.
-- The app connects as app_user (docker/initdb/01-app-role.sql). It owns no table and
-- has no BYPASSRLS, so these policies apply to every query it runs. withTenant() sets
-- app.tenant_id per transaction; if it is not set, current_setting returns NULL and
-- the policies match no rows.

GRANT USAGE ON SCHEMA public TO app_user;

-- Reference data: read-only, no RLS.
GRANT SELECT ON tenants, locations, users TO app_user;

-- Tenant data: no DELETE, no TRUNCATE.
GRANT SELECT, INSERT, UPDATE ON requests, notifications, notification_destinations, tenant_counters TO app_user;

ALTER TABLE requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON requests
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON notifications
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE notification_destinations ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_destinations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON notification_destinations
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE tenant_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_counters FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenant_counters
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
