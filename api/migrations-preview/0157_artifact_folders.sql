CREATE TABLE IF NOT EXISTS artifact_folders (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(name)) BETWEEN 1 AND 100)
);

CREATE TABLE IF NOT EXISTS artifact_folder_members (
  artifact_id TEXT PRIMARY KEY REFERENCES intap_artifacts(id) ON DELETE CASCADE,
  folder_id TEXT NOT NULL REFERENCES artifact_folders(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_artifact_folder_members_folder ON artifact_folder_members(folder_id);
