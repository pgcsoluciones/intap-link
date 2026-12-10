CREATE TABLE IF NOT EXISTS artifact_inventory_classification (
  artifact_id TEXT PRIMARY KEY REFERENCES intap_artifacts(id) ON DELETE CASCADE,
  modality TEXT NOT NULL CHECK(modality IN ('standard','free','plus','team','sponsored','sponsor_master')),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS artifact_inventory_modality ON artifact_inventory_classification(modality,artifact_id);
CREATE TABLE IF NOT EXISTS artifact_inventory_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artifact_id TEXT NOT NULL REFERENCES intap_artifacts(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK(action IN ('classified','folder_changed','delivered','status_changed')),
  actor TEXT NOT NULL,
  previous_value TEXT,
  next_value TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS artifact_inventory_event_history ON artifact_inventory_events(artifact_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS artifact_delivery_once ON artifact_inventory_events(artifact_id) WHERE action='delivered';
