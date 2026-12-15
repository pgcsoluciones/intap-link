-- Preserve complete Master associations present at cutover. A new physical
-- Master assigned to a tenant with an existing profile still needs enablement.
CREATE TABLE kawlink_commercial_master_continuity (
  artifact_id TEXT NOT NULL REFERENCES intap_artifacts(id) ON DELETE CASCADE,
  sponsor_id TEXT NOT NULL REFERENCES sponsor_tenants(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES sponsored_profiles(id) ON DELETE CASCADE,
  owner_user_id TEXT NOT NULL,
  PRIMARY KEY(artifact_id,sponsor_id,profile_id)
);

INSERT INTO kawlink_commercial_master_continuity(artifact_id,sponsor_id,profile_id,owner_user_id)
SELECT a.id,st.id,sp.id,sm.user_id FROM intap_artifacts a
JOIN sponsor_artifacts sa ON sa.artifact_id=a.id AND sa.artifact_role='master' AND sa.status<>'inactive'
JOIN sponsor_tenants st ON st.id=sa.sponsor_id AND st.master_artifact_id=a.id
JOIN sponsor_members sm ON sm.sponsor_id=st.id AND sm.role='owner' AND sm.status='active'
JOIN sponsored_profiles sp ON sp.sponsor_id=st.id AND sp.user_id=sm.user_id AND sp.profile_role='sponsor_owner'
WHERE a.status NOT IN ('revoked','suspended');

DROP VIEW kawlink_commercial_inventory;
CREATE VIEW kawlink_commercial_inventory AS
SELECT a.id, a.public_code AS code,
  CASE
    WHEN a.status IN ('revoked','suspended') OR sa.status='inactive' THEN 'unavailable'
    WHEN a.status='activated' OR a.owner_user_id IS NOT NULL OR a.profile_id IS NOT NULL
      OR sa.beneficiary_user_id IS NOT NULL OR sa.sponsored_profile_id IS NOT NULL
      OR EXISTS(SELECT 1 FROM sponsored_profiles sp WHERE sp.artifact_id=a.id AND sp.user_id IS NOT NULL)
      OR EXISTS(SELECT 1 FROM team_members tm WHERE tm.artifact_id=a.id)
      OR EXISTS(
        SELECT 1 FROM kawlink_commercial_master_continuity prior
        JOIN sponsor_tenants st ON st.id=prior.sponsor_id AND st.master_artifact_id=prior.artifact_id
        JOIN sponsor_members sm ON sm.sponsor_id=st.id AND sm.user_id=prior.owner_user_id
          AND sm.role='owner' AND sm.status='active'
        JOIN sponsored_profiles sp ON sp.id=prior.profile_id AND sp.sponsor_id=st.id
          AND sp.user_id=sm.user_id AND sp.profile_role='sponsor_owner'
        WHERE prior.artifact_id=a.id AND sa.artifact_role='master' AND sa.sponsor_id=st.id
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
