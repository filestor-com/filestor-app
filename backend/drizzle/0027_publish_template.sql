-- Site-wide template for a user's published pages. The template lives on the
-- publishing handle (publish_profile) so every page a user publishes shares
-- one look; the public render route resolves it by the page's creator.
--
-- All columns are nullable or defaulted so existing profiles keep rendering
-- with the prior minimal style.

ALTER TABLE "publish_profile"
  ADD COLUMN IF NOT EXISTS "site_title" text;

ALTER TABLE "publish_profile"
  ADD COLUMN IF NOT EXISTS "theme" text NOT NULL DEFAULT 'minimal';

ALTER TABLE "publish_profile"
  ADD COLUMN IF NOT EXISTS "accent" text;

ALTER TABLE "publish_profile"
  ADD COLUMN IF NOT EXISTS "font" text NOT NULL DEFAULT 'sans';

ALTER TABLE "publish_profile"
  ADD COLUMN IF NOT EXISTS "color_scheme" text NOT NULL DEFAULT 'auto';

ALTER TABLE "publish_profile"
  ADD COLUMN IF NOT EXISTS "show_footer" boolean NOT NULL DEFAULT true;
