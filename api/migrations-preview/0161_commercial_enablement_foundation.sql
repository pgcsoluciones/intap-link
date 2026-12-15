-- GATE-01. Commercial state is separate from ownership and activation.
-- 2026-12-01 00:00 America/Santo_Domingo = 2026-12-01 04:00 UTC.
-- These views classify inventory. Existing activation handlers do not consume them in this lot.

CREATE TABLE commercial_activation_agents (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  changed_by TEXT NOT NULL,
  active INTEGER NOT NULL CHECK (active IN (0,1))
);

CREATE TABLE commercial_agent_events (
  id INTEGER PRIMARY KEY,
  agent_user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('grant','revoke')),
  occurred_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TRIGGER commercial_agent_granted
AFTER INSERT ON commercial_activation_agents WHEN NEW.active=1
BEGIN
  INSERT INTO commercial_agent_events(agent_user_id,email,actor_user_id,action)
  VALUES(NEW.user_id,NEW.email,NEW.changed_by,'grant');
END;

CREATE TRIGGER commercial_agent_changed
AFTER UPDATE ON commercial_activation_agents
WHEN NEW.active<>OLD.active OR (NEW.active=1 AND NEW.email<>OLD.email)
BEGIN
  INSERT INTO commercial_agent_events(agent_user_id,email,actor_user_id,action)
  VALUES(NEW.user_id,NEW.email,NEW.changed_by,CASE NEW.active WHEN 1 THEN 'grant' ELSE 'revoke' END);
END;

-- One enablement per native device. Audit survives removal of the source row or actor.
CREATE TABLE kawlink_commercial_enablements (
  artifact_id TEXT PRIMARY KEY REFERENCES intap_artifacts(id) ON DELETE CASCADE,
  enabled_by TEXT NOT NULL,
  enabled_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE kawmed_code_commercial_enablements (
  code_id TEXT PRIMARY KEY REFERENCES medical_access_codes(id) ON DELETE CASCADE,
  enabled_by TEXT NOT NULL,
  enabled_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE kawmed_master_commercial_enablements (
  master_id TEXT PRIMARY KEY REFERENCES medical_sponsor_masters(id) ON DELETE CASCADE,
  enabled_by TEXT NOT NULL,
  enabled_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE commercial_enablement_events (
  id INTEGER PRIMARY KEY,
  product TEXT NOT NULL CHECK (product IN ('kawlink','kawmed','kawmed_master')),
  device_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  occurred_at TEXT NOT NULL
);

CREATE TRIGGER kawlink_commercial_enabled AFTER INSERT ON kawlink_commercial_enablements
BEGIN
  INSERT INTO commercial_enablement_events(product,device_id,actor_user_id,occurred_at)
  VALUES('kawlink',NEW.artifact_id,NEW.enabled_by,NEW.enabled_at);
END;

CREATE TRIGGER kawmed_code_commercial_enabled AFTER INSERT ON kawmed_code_commercial_enablements
BEGIN
  INSERT INTO commercial_enablement_events(product,device_id,actor_user_id,occurred_at)
  VALUES('kawmed',NEW.code_id,NEW.enabled_by,NEW.enabled_at);
END;

CREATE TRIGGER kawmed_master_commercial_enabled AFTER INSERT ON kawmed_master_commercial_enablements
BEGIN
  INSERT INTO commercial_enablement_events(product,device_id,actor_user_id,occurred_at)
  VALUES('kawmed_master',NEW.master_id,NEW.enabled_by,NEW.enabled_at);
END;

CREATE VIEW kawlink_commercial_inventory AS
SELECT a.id, a.public_code AS code,
  CASE
    WHEN a.status IN ('revoked','suspended') OR sa.status='inactive' THEN 'unavailable'
    WHEN a.status='activated' OR a.owner_user_id IS NOT NULL OR a.profile_id IS NOT NULL
      OR sa.beneficiary_user_id IS NOT NULL OR sa.sponsored_profile_id IS NOT NULL
      OR EXISTS(SELECT 1 FROM sponsored_profiles sp WHERE sp.artifact_id=a.id AND sp.user_id IS NOT NULL)
      OR EXISTS(SELECT 1 FROM team_members tm WHERE tm.artifact_id=a.id)
      OR EXISTS(
        SELECT 1 FROM sponsor_tenants st
        JOIN sponsor_members sm ON sm.sponsor_id=st.id AND sm.role='owner' AND sm.status='active'
        JOIN sponsored_profiles sp ON sp.sponsor_id=st.id AND sp.user_id=sm.user_id AND sp.profile_role='sponsor_owner'
        WHERE sa.artifact_role='master' AND st.id=sa.sponsor_id AND st.master_artifact_id=a.id
      ) THEN 'linked'
    WHEN sa.status='activated' THEN 'review'
    WHEN km.destination IN ('banks','reviews') THEN 'derived'
    WHEN e.artifact_id IS NOT NULL THEN 'enabled'
    WHEN datetime(a.created_at) IS NULL
      OR date(substr(a.created_at,1,10),'+0 days') IS NOT substr(a.created_at,1,10) THEN 'review'
    WHEN datetime(a.created_at) < '2026-12-01 04:00:00' THEN 'legacy'
    ELSE 'pending'
  END AS commercial_state
FROM intap_artifacts a
LEFT JOIN artifact_kit_metadata km ON km.artifact_id=a.id
LEFT JOIN sponsor_artifacts sa ON sa.artifact_id=a.id
LEFT JOIN kawlink_commercial_enablements e ON e.artifact_id=a.id;

CREATE VIEW kawmed_code_commercial_inventory AS
SELECT m.id, m.code,
  CASE
    WHEN m.status='inactive' THEN 'unavailable'
    WHEN m.status='claimed' OR m.claimed_by_user_id IS NOT NULL OR m.medical_profile_id IS NOT NULL THEN 'linked'
    WHEN e.code_id IS NOT NULL THEN 'enabled'
    WHEN datetime(m.created_at) IS NULL
      OR date(substr(m.created_at,1,10),'+0 days') IS NOT substr(m.created_at,1,10) THEN 'review'
    WHEN datetime(m.created_at) < '2026-12-01 04:00:00' THEN 'legacy'
    ELSE 'pending'
  END AS commercial_state
FROM medical_access_codes m LEFT JOIN kawmed_code_commercial_enablements e ON e.code_id=m.id;

CREATE VIEW kawmed_master_commercial_inventory AS
SELECT m.id, m.master_code AS code,
  CASE
    WHEN m.status='inactive' THEN 'unavailable'
    WHEN m.status='claimed' OR m.claimed_by_user_id IS NOT NULL THEN 'linked'
    WHEN e.master_id IS NOT NULL THEN 'enabled'
    WHEN datetime(m.created_at) IS NULL
      OR date(substr(m.created_at,1,10),'+0 days') IS NOT substr(m.created_at,1,10) THEN 'review'
    WHEN datetime(m.created_at) < '2026-12-01 04:00:00' THEN 'legacy'
    ELSE 'pending'
  END AS commercial_state
FROM medical_sponsor_masters m LEFT JOIN kawmed_master_commercial_enablements e ON e.master_id=m.id;
