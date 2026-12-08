-- R4-REV-01: proposed additive migration. Apply only to explicitly approved environment after backup and verified schema. No backfill.
ALTER TABLE profile_review_settings ADD COLUMN google_review_business TEXT NOT NULL DEFAULT '';
