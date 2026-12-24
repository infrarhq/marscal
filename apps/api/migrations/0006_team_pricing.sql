-- Require a fresh review for price previews made before the launch-price revision.
DELETE FROM cloud_quotes;
ALTER TABLE cloud_settings ALTER COLUMN billing_interval SET DEFAULT 'year';
-- Keep any explicitly reviewed billing preference. Fresh instances start yearly.
UPDATE cloud_settings
SET billing_interval = CASE WHEN revision = 0 THEN 'year' ELSE billing_interval END,
    revision = revision + 1
WHERE id = true;
