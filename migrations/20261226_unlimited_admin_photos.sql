-- Keep the existing table and its dependent foreign keys intact. Apply the
-- entire migration as one transaction/batch before deploying the new Worker.
ALTER TABLE pl2_properties RENAME COLUMN image_paths TO image_paths_limited;
ALTER TABLE pl2_properties ADD COLUMN image_paths TEXT NOT NULL DEFAULT '[]' CHECK(json_type(image_paths)='array');
UPDATE pl2_properties SET image_paths = image_paths_limited;
ALTER TABLE pl2_properties DROP COLUMN image_paths_limited;
