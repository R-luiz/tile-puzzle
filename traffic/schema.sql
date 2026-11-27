CREATE TABLE IF NOT EXISTS players (
  id TEXT PRIMARY KEY,
  last_seen INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS players_by_last_seen ON players(last_seen);
