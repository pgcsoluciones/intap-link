-- Authorize email addresses before an activator signs in for the first time.
CREATE TABLE commercial_activation_email_grants (
  email TEXT PRIMARY KEY NOT NULL CHECK (email=lower(trim(email)) AND length(email) BETWEEN 3 AND 254),
  changed_by TEXT NOT NULL,
  active INTEGER NOT NULL CHECK (active IN (0,1))
);

CREATE TABLE commercial_activation_email_events (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('grant','revoke')),
  occurred_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Preserve grants that were still effective. Historical user-based events stay intact.
INSERT OR IGNORE INTO commercial_activation_email_grants(email,changed_by,active)
SELECT g.email,g.changed_by,1
FROM commercial_activation_agents g JOIN users u ON u.id=g.user_id
WHERE g.active=1 AND g.email=lower(trim(u.email));

CREATE TRIGGER commercial_activation_email_granted
AFTER INSERT ON commercial_activation_email_grants WHEN NEW.active=1
BEGIN
  INSERT INTO commercial_activation_email_events(email,actor_user_id,action)
  VALUES(NEW.email,NEW.changed_by,'grant');
END;

CREATE TRIGGER commercial_activation_email_changed
AFTER UPDATE OF active ON commercial_activation_email_grants WHEN NEW.active<>OLD.active
BEGIN
  INSERT INTO commercial_activation_email_events(email,actor_user_id,action)
  VALUES(NEW.email,NEW.changed_by,CASE NEW.active WHEN 1 THEN 'grant' ELSE 'revoke' END);
END;
