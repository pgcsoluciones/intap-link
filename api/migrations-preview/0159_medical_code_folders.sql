-- Compartir carpetas comerciales sin mezclar las credenciales de Link y MED.
CREATE TABLE IF NOT EXISTS medical_code_folder_members (
  medical_code_id TEXT PRIMARY KEY REFERENCES medical_access_codes(id) ON DELETE CASCADE,
  folder_id TEXT NOT NULL REFERENCES artifact_folders(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS medical_folder_members_idx ON medical_code_folder_members(folder_id,medical_code_id);
CREATE TABLE IF NOT EXISTS medical_code_folder_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  medical_code_id TEXT NOT NULL REFERENCES medical_access_codes(id) ON DELETE CASCADE,
  actor TEXT NOT NULL,
  previous_folder TEXT,
  next_folder TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS medical_folder_history_idx ON medical_code_folder_events(medical_code_id,id);
