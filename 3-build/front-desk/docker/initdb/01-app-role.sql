-- The role the app connects as. It owns no tables and cannot bypass row-level security.
-- Local-only password; the same value is in .env.example.
CREATE ROLE app_user LOGIN PASSWORD 'app_local_only' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
