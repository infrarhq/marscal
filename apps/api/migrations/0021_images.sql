-- Photos of people and the logo of the organisation. Another picture is another row, so its
-- address never shows something else and browsers can keep it.
CREATE TABLE images (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_type  text NOT NULL CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp')),
  content       bytea NOT NULL CHECK (octet_length(content) <= 524288),
  width         integer NOT NULL CHECK (width > 0),
  height        integer NOT NULL CHECK (height > 0),
  created_at    timestamptz NOT NULL DEFAULT now()
);
-- Pictures are compressed already.
ALTER TABLE images ALTER COLUMN content SET STORAGE EXTERNAL;

ALTER TABLE users ADD COLUMN image_id uuid REFERENCES images(id) ON DELETE SET NULL;
ALTER TABLE organisation_profile ADD COLUMN logo_id uuid REFERENCES images(id) ON DELETE SET NULL;
