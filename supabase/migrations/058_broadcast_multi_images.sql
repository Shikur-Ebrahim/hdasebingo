-- 058_broadcast_multi_images.sql
-- Support attaching up to 5 images (photo album) in a single broadcast post

ALTER TABLE broadcast_posts
  ADD COLUMN IF NOT EXISTS media_items JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Backfill existing single-media posts into media_items when empty
UPDATE broadcast_posts
SET media_items = jsonb_build_array(
  jsonb_build_object(
    'url', media_url,
    'key', media_key,
    'type', COALESCE(media_type, 'image')
  )
)
WHERE media_url IS NOT NULL
  AND media_url <> ''
  AND (media_items IS NULL OR media_items = '[]'::jsonb);
