CREATE TABLE wardrobe_devices (
  id INTEGER PRIMARY KEY,
  owner TEXT NOT NULL,
  code_hash TEXT UNIQUE,
  challenge TEXT,
  token_hash TEXT UNIQUE,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX wardrobe_devices_owner ON wardrobe_devices(owner);
--> statement-breakpoint
CREATE INDEX wardrobe_devices_expires ON wardrobe_devices(expires);
