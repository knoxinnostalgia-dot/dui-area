-- Apply ONLY to a new, isolated synthetic Neon staging database after 001/002/003.
-- No passwords in this file. Use psql \password (interactive) or secure provider-supported rotation.
BEGIN;
DO $$
BEGIN
  IF current_database() !~ '^dui_staging_[a-z0-9_]{1,35}$' THEN RAISE EXCEPTION 'Not an isolated staging database'; END IF;
  IF (SELECT array_agg(version ORDER BY version) FROM dui.migrations) <> ARRAY[1,2,3] THEN RAISE EXCEPTION 'Wrong migration version'; END IF;
  IF EXISTS(SELECT 1 FROM dui.shops) THEN RAISE EXCEPTION 'Staging database must be empty'; END IF;
  EXECUTE format('REVOKE CREATE ON DATABASE %I FROM PUBLIC',current_database());
  EXECUTE format('REVOKE CONNECT ON DATABASE %I FROM PUBLIC',current_database());
END $$;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE ROLE dui_staging_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE dui_staging_identity LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE dui_staging_operator LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE dui_staging_probe LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT dui_runtime TO dui_staging_runtime WITH INHERIT FALSE, SET TRUE;
GRANT dui_identity TO dui_staging_identity WITH INHERIT FALSE, SET TRUE;
GRANT dui_operator TO dui_staging_operator WITH INHERIT FALSE, SET TRUE;
DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO dui_staging_runtime,dui_staging_identity,dui_staging_operator,dui_staging_probe',current_database());
END $$;
COMMIT;
