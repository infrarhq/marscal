-- Connected accounts are checked in the background, and their owner hears when one stops working.
ALTER TABLE calendar_connections
  ADD COLUMN checked_at     timestamptz,
  ADD COLUMN failing_since  timestamptz,
  -- One email for each failure: cleared when the account works again.
  ADD COLUMN alerted_at     timestamptz;
UPDATE calendar_connections SET failing_since = now() WHERE status = 'error';

ALTER TABLE calendars
  -- reference: holidays, birthdays and the like, kept by the provider.
  ADD COLUMN kind           text NOT NULL DEFAULT 'own'
    CHECK (kind IN ('own', 'shared', 'subscribed', 'reference')),
  -- Left out of the review and of the lists. It never blocks bookings.
  ADD COLUMN ignored        boolean NOT NULL DEFAULT false,
  -- Set on calendars that appeared after the account was connected.
  ADD COLUMN found_at       timestamptz,
  -- Since when the account no longer lists it.
  ADD COLUMN missing_since  timestamptz,
  ADD CONSTRAINT calendars_ignored_free CHECK (NOT (ignored AND check_conflicts));
