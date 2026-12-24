-- Recurrence belongs to a guest's reservation, including when sessions are shared.
ALTER TABLE booking_attendees ADD COLUMN recurrence_id uuid;
UPDATE booking_attendees a SET recurrence_id = b.recurrence_id
  FROM bookings b WHERE b.id = a.booking_id AND b.recurrence_id IS NOT NULL;
CREATE INDEX booking_attendees_series ON booking_attendees (recurrence_id) WHERE recurrence_id IS NOT NULL;
