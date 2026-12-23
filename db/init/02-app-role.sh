#!/bin/sh
# Runs once, when the Postgres volume is first initialised (after 01-schema.sql).
# Creates the restricted login the app uses: it can read/write ticket rows but
# cannot drop or alter tables, create objects, or touch other databases.
set -eu
: "${APP_DB_PASSWORD:?APP_DB_PASSWORD must be set}"
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
     -v app_pw="$APP_DB_PASSWORD" -v db="$POSTGRES_DB" <<'EOSQL'
CREATE ROLE proxydisplay_app LOGIN PASSWORD :'app_pw';
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO proxydisplay_app;
GRANT USAGE ON SCHEMA public TO proxydisplay_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON tickets TO proxydisplay_app;
GRANT USAGE, SELECT ON SEQUENCE tickets_id_seq TO proxydisplay_app;
EOSQL
