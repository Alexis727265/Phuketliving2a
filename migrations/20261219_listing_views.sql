CREATE TABLE IF NOT EXISTS pl2_listing_views (
  listing_id TEXT NOT NULL REFERENCES pl2_properties(id) ON DELETE CASCADE,
  viewer TEXT NOT NULL,
  last_seen INTEGER NOT NULL,
  PRIMARY KEY (listing_id, viewer)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS pl2_listing_views_expiry ON pl2_listing_views(last_seen);
CREATE INDEX IF NOT EXISTS pl2_listing_views_recent ON pl2_listing_views(listing_id,last_seen);
