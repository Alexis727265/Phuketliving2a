# Phuket Living on Cloudflare

[Live website](https://phuketliving.cc.cd/). The `cloudflare-migration` branch builds the Worker for this site. The original Netlify source remains on `main`, and `backup/pre-cloudflare-migration-20261126` preserves the last Supabase-backed Worker source.

Run `npm ci` and `npm run build` with Node 24. The build tests the browser client, search, media boundaries, and listing and inquiry workflows, and emits the Worker in `release/`. Deploy with Wrangler from the Cloudflare account owning the configured bindings.

The Worker hosts the existing public site and serves its APIs. D1 stores listings, owner contacts, inquiries, and the administrator identity mapping. The private Standard R2 bucket stores photos and MP4s. Photo paths and listing IDs match the originals; public listing and video links retain their previous routes. Cloudflare Access protects `/studio` and its API. Approved administrators use the emailed one-time code. The Worker checks the signed application token and the D1 administrator mapping independently.

Apply `cloudflare/schema.sql` when provisioning a new database. To move data, copy every source media object to R2 with the same relative key under `images/` or `videos/`. Preserve and compare object checksums, and import database rows with the same IDs and timestamps. Store arrays and JSON details as serialized JSON and PostgreSQL booleans as SQLite integers. Keep private records out of static assets and GitHub. The pre-migration archive includes all application tables, file checksums and the deployed Worker source. Provider-managed credentials and sessions stay in their original services.

Admin photos are prepared as high-quality JPEGs at up to 8K (7680 × 4320, or 4320 × 7680 portrait), without the previous input-size or 3 MB compression restriction. Each upload uses the Free zone’s 100 MB request-size ceiling and streams to R2. The existing ten-photo gallery remains unchanged.

Admins can upload one MP4 up to 100 MB per listing. The browser uploads in 8 MiB parts so a retry can resume without resending completed parts. A listing is updated after all uploads finish. Older attached media is removed only after the save succeeds or the listing is deleted. Video playback supports byte ranges and serves published listings only. A signed-in administrator can preview draft videos via Access.

The staging Worker uses the same copied data with `STAGING_READ_ONLY=1`, which blocks contact, listing, and media writes. It excludes previews from indexing and analytics. Keep this flag out of the production Worker deployment.

## Public photos and privacy

The public site uses the Cloudflare Images binding to make WebP copies on demand. Originals stay in the private R2 bucket. Public requests must pass the listing visibility check and match the current source ETag. Deleting a photo also removes its display copies. Keep the Images binding in the Worker configuration when releasing. The original JPEG is the fallback on transformation errors.

Public listings, rental guides, gallery views, and discovery images use a single 720p WebP URL on all connections. The resize fits 1280 × 720 in landscape or 720 × 1280 in portrait, with no cropping or upscaling. A 4:5 flyer is 720 × 900. The homepage uses a 961 × 720 copy of the original coast photograph. The map textures are unchanged.

After an admin upload, the Worker prepares the private 720p copy in the background. Dashboard thumbnails use that copy with admin authentication and no browser storage. Full admin previews and the original uploads remain available. Older 1080p copies are ignored until the corresponding listing photo is deleted.

The build precompresses public homepage HTML, scripts and CSS with Brotli and gzip. Listing data remains dynamic. Content hashes version the shared styles and the map texture pack. Desktop cards request a second photo only on hover.

The inbox flags inquiries 90 days after receipt for manual review. Check for more recent contact on other channels before counting 90 days from the last contact. Remove closed inquiries when no longer necessary, subject to ongoing obligations and claims. The site does not automatically delete customer messages.
