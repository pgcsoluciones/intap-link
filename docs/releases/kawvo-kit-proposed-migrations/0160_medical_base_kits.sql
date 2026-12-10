-- Native MED identity: no synthetic Link artifact and no legacy backfill.
CREATE TABLE IF NOT EXISTS medical_base_kits (
  medical_code_id TEXT PRIMARY KEY REFERENCES medical_access_codes(id) ON DELETE RESTRICT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS medical_kit_requests (
  actor TEXT NOT NULL,
  request_key TEXT NOT NULL,
  request_payload TEXT NOT NULL,
  batch_id TEXT NOT NULL UNIQUE REFERENCES medical_code_batches(id) ON DELETE RESTRICT,
  receipt_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(actor, request_key)
);
