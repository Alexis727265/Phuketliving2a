# Phuket Living on Cloudflare

[Live website](https://phuketliving.cc.cd/). The `cloudflare-migration` branch builds the Worker for this site. The original Netlify source remains on `main`, and `backup/pre-cloudflare-migration-20261126` preserves the last Supabase-backed Worker source.

Run `npm ci` and `npm run build` with Node 24. The build tests the browser client, search, media boundaries, and listing and inquiry workflows, and emits the Worker in `release/`. Deploy with Wrangler from the Cloudflare account owning the configured bindings.

The Worker hosts the existing public site and serves its APIs. D1 stores listings, owner contacts, inquiries, and the administrator identity mapping. The private Standard R2 bucket stores photos and MP4s. Photo paths and listing IDs match the originals; public listing and video links retain their previous routes. Cloudflare Access protects `/studio` and its API. Approved administrators use the emailed one-time code. The Worker checks the signed application token and the D1 administrator mapping independently.

Apply `cloudflare/schema.sql` when provisioning a new database. To move data, copy every source media object to R2 with the same relative key under `images/` or `videos/`. Preserve and compare object checksums, and import database rows with the same IDs and timestamps. Store arrays and JSON details as serialized JSON and PostgreSQL booleans as SQLite integers. Keep private records out of static assets and GitHub. The pre-migration archive includes all application tables, file checksums and the deployed Worker source. Provider-managed credentials and sessions stay in their original services.

Admin photos are prepared as high-quality JPEGs at up to 8K (7680 × 4320, or 4320 × 7680 portrait), without the previous input-size or 3 MB compression restriction. Each upload uses the Free zone’s 100 MB request-size ceiling and streams to R2. Authenticated administrators can upload any number of photos per listing, subject to platform limits. Public submissions remain closed. Galleries and card previews display all attached photos.

Admins can upload one MP4 up to 100 MB per listing. The browser uploads in 8 MiB parts so a retry can resume without resending completed parts. A listing is updated after all uploads finish. Older attached media is removed only after the save succeeds or the listing is deleted. Video playback supports byte ranges and serves published listings only. A signed-in administrator can preview draft videos via Access.

The staging Worker uses the same copied data with `STAGING_READ_ONLY=1`, which blocks contact, listing, and media writes. It excludes previews from indexing and analytics. Keep this flag out of the production Worker deployment.

## Public photos and privacy

The public site uses the Cloudflare Images binding to produce a single 720p WebP per listing photo, targeting 70 KB and capped at 80,000 bytes. Landscape images fit within 1280 × 720; portrait images fit within 720 × 1280. With unusual image complexity the encoder may lower quality or reduce dimensions to stay within the budget. Originals stay in private R2 storage: no destructive recompression. Public requests must pass the listing visibility check and current source ETag check. The Worker never substitutes a multi-megabyte original when the optimized derivative is unavailable.

Cards, rental guides, inline listing photos, shared links and fullscreen all use the same 720p WebP URL, including legacy 1080p request aliases. Existing compatible 720p copies are reused or recompressed without downloading the original. New uploads prepare the private derivative in the background. All listing display copies are removed when their source is deleted.

The build precompresses homepage HTML, scripts and CSS with Brotli and gzip. Each card renders only its cover initially and stores other photo paths as inert metadata. The swipe controller holds only the current image and its immediate neighbors, warming one photo at a time. Fullscreen loads only the selected photo and reuses a loaded inline image. Data Saver and 2G connections skip speculative requests; dashboard previews use the compressed WebP too.

The inbox flags inquiries 90 days after receipt for manual review. Check for more recent contact on other channels before counting 90 days from the last contact. Remove closed inquiries when no longer necessary, subject to ongoing obligations and claims. The site does not automatically delete customer messages.
