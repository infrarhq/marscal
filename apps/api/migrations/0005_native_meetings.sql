-- Conference-owning calendar events survive ordinary mirror refreshes.
ALTER TABLE booking_references ADD COLUMN is_conference boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX booking_one_conference ON booking_references (booking_id) WHERE is_conference;
