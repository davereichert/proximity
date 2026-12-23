-- Runs once, when the Postgres volume is first initialised.
CREATE TABLE tickets (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name          TEXT        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  problem       TEXT        NOT NULL CHECK (char_length(problem) BETWEEN 1 AND 2000),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  registered_at TIMESTAMPTZ NULL
);
CREATE INDEX tickets_open_created_idx ON tickets (created_at DESC) WHERE registered_at IS NULL;
CREATE INDEX tickets_registered_idx   ON tickets (registered_at DESC) WHERE registered_at IS NOT NULL;
