-- People added to an existing booking by a host or by the guest who booked it.
-- They are invited to the meeting but never hold a seat, and their manage link
-- only lets them view the booking and leave it.
ALTER TABLE booking_attendees
  ADD COLUMN added_by text CHECK (added_by IN ('host', 'attendee')),
  ADD COLUMN added_by_user_id uuid REFERENCES users ON DELETE SET NULL,
  ADD COLUMN added_by_attendee_id uuid REFERENCES booking_attendees ON DELETE SET NULL,
  ADD CONSTRAINT booking_attendees_added_by CHECK (
    (added_by IS NULL AND added_by_user_id IS NULL AND added_by_attendee_id IS NULL)
    OR (added_by = 'host' AND added_by_attendee_id IS NULL)
    OR (added_by = 'attendee' AND added_by_user_id IS NULL));

-- Seat counts only look at the people who booked.
CREATE INDEX booking_attendees_bookers ON booking_attendees (booking_id)
  WHERE cancelled_at IS NULL AND added_by IS NULL;

ALTER TABLE event_types ADD COLUMN guests_can_add_attendees boolean NOT NULL DEFAULT true;
