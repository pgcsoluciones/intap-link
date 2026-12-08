-- R4-REV-01: proposed additive migration, same independent sponsored authority. No backfill.
ALTER TABLE sponsored_review_settings ADD COLUMN google_review_business TEXT NOT NULL DEFAULT '';
