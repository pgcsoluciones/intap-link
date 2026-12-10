-- KAW-KIT-001 / KIT-R01
-- One base kit per principal artifact.
CREATE TABLE IF NOT EXISTS artifact_base_kits (
  artifact_id TEXT PRIMARY KEY
    REFERENCES intap_artifacts(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
