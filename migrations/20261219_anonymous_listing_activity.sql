CREATE TABLE IF NOT EXISTS pl2_listing_presence (
  listing_id TEXT NOT NULL REFERENCES pl2_properties(id) ON DELETE CASCADE,
  visit_hash TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  active INTEGER NOT NULL CHECK(active IN (0,1)),
  PRIMARY KEY (listing_id, visit_hash)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS pl2_listing_presence_expiry ON pl2_listing_presence(last_seen);
CREATE INDEX IF NOT EXISTS pl2_listing_presence_live ON pl2_listing_presence(listing_id, active, last_seen);
CREATE TABLE IF NOT EXISTS pl2_listing_activity_minutes (
  listing_id TEXT NOT NULL REFERENCES pl2_properties(id) ON DELETE CASCADE,
  minute INTEGER NOT NULL,
  view_count INTEGER NOT NULL CHECK(view_count>0),
  PRIMARY KEY (listing_id,minute)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS pl2_listing_activity_expiry ON pl2_listing_activity_minutes(minute);
