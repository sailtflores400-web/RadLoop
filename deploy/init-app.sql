\set ON_ERROR_STOP on
\getenv pwd RADLOOP_APP_PASSWORD
CREATE ROLE radloop_app LOGIN PASSWORD :'pwd' NOSUPERUSER NOCREATEDB NOCREATEROLE;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE radloop TO radloop_app;
GRANT USAGE ON SCHEMA public TO radloop_app;
-- Alembic migrations should explicitly grant only needed access to each table.
