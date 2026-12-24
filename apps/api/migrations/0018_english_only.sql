-- Marscal is in English only: databases made before drop the language of each person.
ALTER TABLE users DROP COLUMN IF EXISTS locale;
ALTER TABLE booking_attendees DROP COLUMN IF EXISTS locale;
ALTER TABLE organisation_invitations DROP COLUMN IF EXISTS locale;
UPDATE instance_settings SET value = value - 'defaultLocale' WHERE value ? 'defaultLocale';
