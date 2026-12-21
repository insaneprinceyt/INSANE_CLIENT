CREATE TABLE launcher_activity (
  platform TEXT NOT NULL,
  installation_hash TEXT NOT NULL,
  last_seen INTEGER NOT NULL,
  PRIMARY KEY (platform, installation_hash)
) WITHOUT ROWID;
--> statement-breakpoint
CREATE INDEX launcher_activity_seen ON launcher_activity(last_seen);
