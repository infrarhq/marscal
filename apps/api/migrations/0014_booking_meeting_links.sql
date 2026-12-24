-- Keep the current link usable while a replacement conference is being prepared.
ALTER TABLE bookings ADD COLUMN link_change_id uuid;
ALTER TABLE booking_references ADD COLUMN pending_link_id uuid UNIQUE;
