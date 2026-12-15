ALTER TABLE commercial_enablement_events
  ADD COLUMN action TEXT NOT NULL DEFAULT 'enable' CHECK (action IN ('enable','block'));
