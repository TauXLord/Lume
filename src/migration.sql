BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS accounts(
 id TEXT PRIMARY KEY, user TEXT UNIQUE NOT NULL, hash TEXT NOT NULL, seed BLOB NOT NULL,
 recovery TEXT NOT NULL, profile TEXT NOT NULL DEFAULT '{}', created INTEGER DEFAULT(unixepoch())
);
CREATE TABLE IF NOT EXISTS sessions(
 id TEXT PRIMARY KEY, digest TEXT UNIQUE NOT NULL, owner TEXT REFERENCES accounts ON DELETE CASCADE,
 device TEXT, seen INTEGER DEFAULT(unixepoch()), expires INTEGER DEFAULT(unixepoch()+2592000)
);
CREATE INDEX IF NOT EXISTS sessions_owner ON sessions(owner);
CREATE TABLE IF NOT EXISTS contacts(
 owner TEXT REFERENCES accounts ON DELETE CASCADE, other TEXT REFERENCES accounts ON DELETE CASCADE,
 state TEXT CHECK(state IN ('pending','incoming','blocked','friend')), PRIMARY KEY(owner,other)
);
CREATE TABLE IF NOT EXISTS policies(scope TEXT PRIMARY KEY, body TEXT NOT NULL);
PRAGMA user_version=1;
COMMIT;
