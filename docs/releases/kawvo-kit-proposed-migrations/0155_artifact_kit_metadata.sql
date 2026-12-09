-- KAW-KIT-001. Apply before deploying kit-aware API.
CREATE TABLE IF NOT EXISTS artifact_kit_metadata (
 artifact_id TEXT PRIMARY KEY REFERENCES intap_artifacts(id) ON DELETE CASCADE,
 destination TEXT NOT NULL DEFAULT 'profile' CHECK(destination IN ('profile','banks','reviews')),
 name TEXT NOT NULL DEFAULT '' CHECK(length(name)<=120),
 location TEXT NOT NULL DEFAULT '' CHECK(length(location)<=160),
 updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS artifact_kit_requests (
 id TEXT PRIMARY KEY,
 fingerprint TEXT NOT NULL,
 response_json TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Private labels do not confer kit destination authority.
CREATE TABLE IF NOT EXISTS artifact_private_metadata (
 artifact_id TEXT PRIMARY KEY REFERENCES intap_artifacts(id) ON DELETE CASCADE,
 name TEXT NOT NULL DEFAULT '' CHECK(length(name)<=120),
 location TEXT NOT NULL DEFAULT '' CHECK(length(location)<=160),
 updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
